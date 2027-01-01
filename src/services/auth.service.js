const httpStatus = require('http-status');
const bcrypt = require('bcryptjs');
const config = require('../config/config');
const tokenService = require('./token.service');
const userService = require('./user.service');
const auditService = require('./audit.service');
const securityPolicyService = require('./securityPolicy.service');
const authAbuseService = require('./authAbuse.service');
const sessionService = require('./session.service');
const { MfaChallenge, Token, User } = require('../models/index');
const ApiError = require('../utils/ApiError');
const { tokenTypes } = require('../config/tokens');

const DUMMY_PASSWORD_HASH = bcrypt.hashSync('dummy-password-for-unknown-account', config.auth.passwordHashCost);

/**
 * Login with username and password. Unknown accounts still perform a bcrypt
 * comparison against a dummy hash so response timing does not disclose whether
 * the address exists.
 * @param {string} email
 * @param {string} password
 * @param {{ipAddress?: string}} [context]
 * @returns {Promise<User>}
 */
const loginUserWithEmailAndPassword = async (email, password, context = {}) => {
  const rateContext = { account: email, ipAddress: context.ipAddress };
  await authAbuseService.assertNotBlocked('login', rateContext);
  const user = await userService.getUserByEmail(email);
  const candidate = Buffer.byteLength(String(password || ''), 'utf8') > 72 ? '' : String(password || '');
  const passwordMatches = await bcrypt.compare(candidate, user ? user.password : DUMMY_PASSWORD_HASH);
  if (!user || !passwordMatches) {
    await authAbuseService.recordAttempt('login', rateContext);
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Incorrect email or password');
  }
  await authAbuseService.clear('login', rateContext);
  return user;
};

/**
 * Logout
 * @param {string} refreshToken
 * @returns {Promise}
 */
const logout = async (refreshToken) => {
  const refreshTokenDoc = await Token.findOne({ token: refreshToken, type: tokenTypes.REFRESH, blacklisted: false });
  if (!refreshTokenDoc) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Not found');
  }
  await refreshTokenDoc.deleteOne();
  await sessionService.invalidateSessionCache(refreshTokenDoc.user);
  return refreshTokenDoc;
};

/**
 * A failed refresh that matches a recently rotated token is a simultaneous
 * rotation losing its claim inside the bounded grace window. It is not replay
 * and must not revoke the winning session. A token outside that window is
 * treated as reuse and revokes only its own session family.
 */
const handleRefreshFailure = async (refreshToken, payload, user, requestId) => {
  const rotation = await tokenService.findRotatedRefreshSession(refreshToken, payload);
  if (!rotation || tokenService.isWithinRefreshRotationGrace(rotation.rotatedAt)) return false;
  const result = await Token.deleteOne({
    _id: rotation.sessionId,
    user: payload.sub,
    type: tokenTypes.REFRESH,
  });
  if (result.deletedCount) await sessionService.invalidateSessionCache(payload.sub);
  if (user) {
    await auditService.recordAuditSafe({
      action: 'auth.refresh_token_reuse_detected',
      resourceType: 'user',
      resourceId: user._id,
      actor: user,
      requestId,
      metadata: { sessionsRevoked: result.deletedCount || 0, sessionId: String(rotation.sessionId) },
    });
  }
  return true;
};

/**
 * Refresh auth tokens. The session row must already exist (created at login or
 * MFA completion); rotation claims that row atomically and never upserts.
 * @param {string} refreshToken
 * @returns {Promise<Object>}
 */
const refreshAuth = async (refreshToken, context = {}) => {
  let payload;
  try {
    payload = tokenService.verifyRefreshToken(refreshToken);
  } catch (error) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
  const user = await User.findById(payload.sub);
  if (!user) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
  const session = await tokenService.findRefreshSession(payload, refreshToken);
  if (!session) {
    await handleRefreshFailure(refreshToken, payload, user, context.requestId).catch(() => {});
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
  if (!tokenService.isTokenPasswordCurrent(refreshToken, user)) {
    await Token.deleteOne({ _id: session._id, token: session.token, user: user._id, type: tokenTypes.REFRESH });
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }

  const policy = await securityPolicyService.getPolicy();
  if (sessionService.isIdleExpired(session, policy.session.idleTimeoutMinutes)) {
    await Token.deleteOne({ _id: session._id, token: session.token, user: user._id, type: tokenTypes.REFRESH });
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Session expired due to inactivity', true, '', 'SESSION_IDLE_TIMEOUT');
  }
  if (!securityPolicyService.isIpAllowedByPolicy(policy, user.role, context.ipAddress)) {
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'Admin access is not allowed from this IP address',
      true,
      '',
      'ADMIN_IP_DENIED'
    );
  }

  const tokens = await tokenService.rotateAuthTokens(user, session, context);
  if (!tokens) {
    await handleRefreshFailure(refreshToken, payload, user, context.requestId).catch(() => {});
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
  return { tokens, user, sessionId: session._id };
};

const clearPendingEmailChange = async (userId) => {
  await Token.deleteMany({ user: userId, type: tokenTypes.EMAIL_CHANGE });
  await User.updateOne(
    { _id: userId },
    { $set: { pendingEmail: null, pendingEmailRequestedAt: null, pendingEmailExpiresAt: null } }
  );
};

/**
 * Reset password
 * @param {string} resetPasswordToken
 * @param {string} newPassword
 * @returns {Promise}
 */
const resetPassword = async (resetPasswordToken, newPassword) => {
  try {
    const resetPasswordTokenDoc = await tokenService.verifyToken(resetPasswordToken, tokenTypes.RESET_PASSWORD);
    const user = await userService.getUserById(resetPasswordTokenDoc.user);
    if (!user) {
      throw new Error();
    }
    // Revoke every existing session before changing the password. If either write fails,
    // the user can still authenticate with the old password, but no stolen session survives.
    await Token.deleteMany({
      user: user.id,
      type: { $in: [tokenTypes.REFRESH, tokenTypes.RESET_PASSWORD] },
    });
    await sessionService.invalidateSessionCache(user.id);
    await clearPendingEmailChange(user.id);
    await MfaChallenge.deleteMany({ user: user.id });
    await userService.updateUserById(user.id, { password: newPassword });
    return await userService.getUserById(user.id);
  } catch (error) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Password reset failed');
  }
};

/**
 * @desc    Change Password Service
 * @param   { String } currentPassword - Current user password
 * @param   { String } password - User's password
 * @param   { String } userId - User ID
 * @return  { Promise }
 */
const passwordChange = async (currentPassword, password, userId) => {
  // 1) Check if password and passwordConfirmation are not the same
  if (!password) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Please input your new Password!');
  }
  const user = await User.findById(userId).select('+password');
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }
  const isPasswordMatch = await user.isPasswordMatch(currentPassword);

  // 2) Check if currentPassword isn't the same of user password
  if (!isPasswordMatch) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Passwords do not match!');
  }

  // Check if new password is the same as current password
  if (!(await user.isPasswordMatch(password))) {
    // 3) Revoke existing sessions first; if the password write fails, the old password still works
    await Token.deleteMany({
      user: user.id,
      type: { $in: [tokenTypes.REFRESH, tokenTypes.RESET_PASSWORD] },
    });
    await sessionService.invalidateSessionCache(user.id);
    await clearPendingEmailChange(user.id);
    await MfaChallenge.deleteMany({ user: user.id });
    user.password = password;
    await user.save();
  } else {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Old Password and New Password Cannot be the same!');
  }

  // 4) If everything is OK, send data
  return user;
};

/**
 * Verify email
 * @param {string} verifyEmailToken
 * @returns {Promise}
 */
const verifyEmail = async (verifyEmailToken) => {
  try {
    const verifyEmailTokenDoc = await tokenService.verifyToken(verifyEmailToken, tokenTypes.VERIFY_EMAIL);
    const user = await userService.getUserById(verifyEmailTokenDoc.user);
    if (!user) {
      throw new Error();
    }
    await Token.deleteMany({ user: user.id, type: tokenTypes.VERIFY_EMAIL });
    await userService.updateUserById(user.id, { isEmailVerified: true });
    return await userService.getUserById(user.id);
  } catch (error) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Email verification failed');
  }
};

module.exports = {
  loginUserWithEmailAndPassword,
  logout,
  refreshAuth,
  resetPassword,
  passwordChange,
  verifyEmail,
};
