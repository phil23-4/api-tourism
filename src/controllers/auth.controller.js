const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const logger = require('../config/logger');
const {
  authService,
  userService,
  tokenService,
  softDeleteService,
  auditService,
  sessionService,
  securityPolicyService,
  mfaService,
  authAbuseService,
  authEmailService,
} = require('../services');
const { Token } = require('../models');
const { tokenTypes } = require('../config/tokens');

// Registration answers identically whether or not the email is already in use;
// a response that differs would let an attacker enumerate accounts.
const REGISTER_ACCEPTED = Object.freeze({
  status: 'success',
  message: 'Check your inbox for the next steps.',
});

const sessionContext = (req) => ({
  userAgent: (req.get && req.get('user-agent') ? String(req.get('user-agent')).slice(0, 512) : null) || null,
  ipAddress: (req.ip ? String(req.ip).slice(0, 64) : null) || null,
});

const isDuplicateEmailError = (error) =>
  error.errorCode === 'EMAIL_TAKEN' || Boolean(error.code === 11000 && error.keyPattern && error.keyPattern.email);

/**
 * Send the follow-up email that matches the account state without exposing it
 * to the caller: a verification link for a new/unverified account, a reset link
 * for an existing account, and a restore link for a soft-deleted account.
 * @param {User|null} user
 * @returns {Promise<void>}
 */
const sendRegistrationEmail = async (user) => {
  if (!user) return;

  if (user.deletedAt) {
    if (user.purgedAt) return;
    const token = await tokenService.generateAccountRestoreToken(user.email);
    if (token) await authEmailService.enqueueAccountRestoreEmail({ email: user.email, token, userId: user._id });
    return;
  }

  // Deactivated accounts cannot sign in or be restored through registration.
  if (user.active === false) return;

  if (!user.isEmailVerified) {
    const token = await tokenService.generateVerifyEmailToken(user);
    await authEmailService.enqueueVerificationEmail({ email: user.email, token, userId: user._id });
    return;
  }

  const token = await tokenService.generateResetPasswordToken(user.email);
  if (token) await authEmailService.enqueueAccountExistsEmail({ email: user.email, token, userId: user._id });
};

// A failed email must not change the response, or it would leak which branch ran.
const notifyRegistration = async (user) => {
  try {
    await sendRegistrationEmail(user);
  } catch (error) {
    logger.error('Failed to send registration email', {
      userId: user ? String(user.id) : undefined,
      error: error.message,
    });
  }
};

const register = catchAsync(async (req, res) => {
  // Usernames are public, so a collision is reported normally. This check runs
  // before the email lookup so it can never reveal whether an email is taken.
  if (await userService.isUsernameTaken(req.body.username)) {
    throw new ApiError(httpStatus.CONFLICT, 'Username already taken', true, '', 'USERNAME_TAKEN');
  }

  const existing = await userService.getUserByEmailIncludingDeleted(req.body.email);

  if (existing) {
    await auditService.recordAuditSafe({
      action: 'auth.registration_attempted',
      resourceType: 'user',
      resourceId: existing._id,
      requestId: req.id,
      metadata: { emailExists: true },
    });
    await notifyRegistration(existing);
  } else {
    try {
      const user = await userService.createUser(req.body);
      await auditService.recordAuditSafe({
        action: 'auth.registered',
        resourceType: 'user',
        resourceId: user._id,
        actor: user,
        requestId: req.id,
        metadata: { role: user.role },
      });
      await notifyRegistration(user);
    } catch (error) {
      if (!isDuplicateEmailError(error)) throw error;
      // Lost a race with a concurrent registration for the same address.
      await notifyRegistration(await userService.getUserByEmailIncludingDeleted(req.body.email));
    }
  }

  res.status(httpStatus.ACCEPTED).json(REGISTER_ACCEPTED);
});

const login = catchAsync(async (req, res) => {
  const { email, password } = req.body;
  let user;
  try {
    user = await authService.loginUserWithEmailAndPassword(email, password, { ipAddress: req.ip });
  } catch (error) {
    if (error.statusCode === httpStatus.UNAUTHORIZED) {
      const existing = await userService.getUserByEmail(email);
      if (existing) {
        await auditService.recordAuditSafe({
          action: 'auth.login_failed',
          resourceType: 'user',
          resourceId: existing._id,
          requestId: req.id,
          metadata: sessionContext(req),
        });
      }
    }
    throw error;
  }
  const policy = await securityPolicyService.getPolicy();
  if (!securityPolicyService.isIpAllowedByPolicy(policy, user.role, req.ip)) {
    await auditService.recordAuditSafe({
      action: 'security.ip_access_denied',
      resourceType: 'user',
      resourceId: user._id,
      actor: user,
      requestId: req.id,
      metadata: { ...sessionContext(req), stage: 'login' },
    });
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'Admin access is not allowed from this IP address',
      true,
      '',
      'ADMIN_IP_DENIED'
    );
  }

  const mfa = await mfaService.getStatus(user._id);
  if (mfa.enabled) {
    const challenge = await mfaService.createLoginChallenge({
      user,
      context: sessionContext(req),
      requestId: req.id,
    });
    return res.status(httpStatus.ACCEPTED).send({
      status: 'success',
      mfaRequired: true,
      mfaToken: challenge.mfaToken,
      expiresAt: challenge.expiresAt,
    });
  }

  const tokens = await tokenService.generateAuthTokens(user, sessionContext(req));
  await auditService.recordAuditSafe({
    action: 'auth.login_succeeded',
    resourceType: 'user',
    resourceId: user._id,
    actor: user,
    requestId: req.id,
    metadata: { ...sessionContext(req), mfa: false },
  });
  const mfaEnrollmentRequired = policy.mfa.requiredRoles.includes(user.role);
  return res.send({ user, tokens, ...(mfaEnrollmentRequired ? { mfaEnrollmentRequired: true } : {}) });
});

const verifyMfa = catchAsync(async (req, res) => {
  const { user, method } = await mfaService.verifyLoginChallenge({
    mfaToken: req.body.mfaToken,
    code: req.body.code,
    context: sessionContext(req),
    requestId: req.id,
  });
  const policy = await securityPolicyService.getPolicy();
  if (!securityPolicyService.isIpAllowedByPolicy(policy, user.role, req.ip)) {
    await auditService.recordAuditSafe({
      action: 'security.ip_access_denied',
      resourceType: 'user',
      resourceId: user._id,
      actor: user,
      requestId: req.id,
      metadata: { ...sessionContext(req), stage: 'mfa_verify' },
    });
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'Admin access is not allowed from this IP address',
      true,
      '',
      'ADMIN_IP_DENIED'
    );
  }
  const tokens = await tokenService.generateAuthTokens(user, sessionContext(req));
  await auditService.recordAuditSafe({
    action: 'auth.login_succeeded',
    resourceType: 'user',
    resourceId: user._id,
    actor: user,
    requestId: req.id,
    metadata: { ...sessionContext(req), mfa: true, method },
  });
  res.send({ user, tokens });
});

const getMfaStatus = catchAsync(async (req, res) => {
  const status = await mfaService.getStatus(req.user._id);
  res.status(httpStatus.OK).json({ status: 'success', mfa: status });
});

const setupMfa = catchAsync(async (req, res) => {
  const setup = await mfaService.startSetup({ user: req.user, password: req.body.password });
  res.status(httpStatus.OK).json({ status: 'success', ...setup });
});

const confirmMfa = catchAsync(async (req, res) => {
  const { recoveryCodes } = await mfaService.confirmSetup({
    user: req.user,
    code: req.body.code,
    context: sessionContext(req),
    requestId: req.id,
  });
  const revokedSessions = await sessionService.revokeAllSessions(req.user._id, {
    exceptSessionId: req.auth ? req.auth.sessionId : null,
  });
  res.status(httpStatus.OK).json({ status: 'success', enabled: true, recoveryCodes, revokedSessions });
});

const disableMfa = catchAsync(async (req, res) => {
  const result = await mfaService.disable({
    user: req.user,
    password: req.body.password,
    code: req.body.code,
    context: sessionContext(req),
    requestId: req.id,
  });
  const revokedSessions = await sessionService.revokeAllSessions(req.user._id, {
    exceptSessionId: req.auth ? req.auth.sessionId : null,
  });
  res.status(httpStatus.OK).json({ status: 'success', enabled: false, method: result.method, revokedSessions });
});

const regenerateRecoveryCodes = catchAsync(async (req, res) => {
  const { recoveryCodes } = await mfaService.regenerateRecoveryCodes({
    user: req.user,
    password: req.body.password,
    code: req.body.code,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', recoveryCodes });
});

const logout = catchAsync(async (req, res) => {
  const session = await authService.logout(req.body.refreshToken);
  await auditService.recordAuditSafe({
    action: 'auth.logged_out',
    resourceType: 'session',
    resourceId: session._id,
    actor: { id: session.user },
    requestId: req.id,
    metadata: { userId: session.user },
  });
  res.status(httpStatus.NO_CONTENT).send();
});

const refreshTokens = catchAsync(async (req, res) => {
  const { tokens, user, sessionId } = await authService.refreshAuth(req.body.refreshToken, {
    ...sessionContext(req),
    requestId: req.id,
  });
  await auditService.recordAuditSafe({
    action: 'auth.token_refreshed',
    resourceType: 'session',
    resourceId: sessionId,
    actor: user,
    requestId: req.id,
    metadata: sessionContext(req),
  });
  res.send({ ...tokens });
});

const forgotPassword = catchAsync(async (req, res) => {
  const rateContext = { account: req.body.email, ipAddress: req.ip };
  await authAbuseService.assertNotBlocked('forgot-password', rateContext);
  await authAbuseService.recordAttempt('forgot-password', rateContext);
  const user = await userService.getUserByEmail(req.body.email);
  // Always return 204: revealing whether the email exists enables account enumeration.
  if (!user) return res.status(httpStatus.NO_CONTENT).send();

  if (!user.isEmailVerified) {
    // A password reset link must never be delivered to an unverified address.
    // Send the address-verification link instead so the owner can verify first.
    const verifyEmailToken = await tokenService.generateVerifyEmailToken(user);
    await authEmailService.enqueueVerificationEmail({ email: user.email, token: verifyEmailToken, userId: user._id });
    await auditService.recordAuditSafe({
      action: 'auth.verification_email_sent',
      resourceType: 'user',
      resourceId: user._id,
      requestId: req.id,
      metadata: { ...sessionContext(req), reason: 'forgot_password_unverified' },
    });
    return res.status(httpStatus.NO_CONTENT).send();
  }

  const resetPasswordToken = await tokenService.generateResetPasswordToken(user.email);
  if (resetPasswordToken) {
    await authEmailService.enqueuePasswordResetEmail({ email: user.email, token: resetPasswordToken, userId: user._id });
    await auditService.recordAuditSafe({
      action: 'auth.password_reset_requested',
      resourceType: 'user',
      resourceId: user._id,
      requestId: req.id,
      metadata: sessionContext(req),
    });
  }
  res.status(httpStatus.NO_CONTENT).send();
});

const resetPassword = catchAsync(async (req, res) => {
  const token = req.body.token || req.query.token;
  if (!token) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'A reset password token is required');
  }
  const user = await authService.resetPassword(token, req.body.password);
  await auditService.recordAuditSafe({
    action: 'auth.password_reset_completed',
    resourceType: 'user',
    resourceId: user._id,
    actor: user,
    requestId: req.id,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

const requestAccountRestore = catchAsync(async (req, res) => {
  const token = await tokenService.generateAccountRestoreToken(req.body.email);
  if (token) {
    const user = await userService.getUserByEmailIncludingDeleted(req.body.email);
    if (user) {
      await authEmailService.enqueueAccountRestoreEmail({ email: req.body.email, token, userId: user._id });
      await auditService.recordAuditSafe({
        action: 'auth.account_restore_requested',
        resourceType: 'user',
        resourceId: user._id,
        requestId: req.id,
      });
    }
  }
  // Always 204 to avoid revealing whether an account exists and is deleted.
  res.status(httpStatus.NO_CONTENT).send();
});

const confirmAccountRestore = catchAsync(async (req, res) => {
  const token = req.body.token || req.query.token;
  if (!token) throw new ApiError(httpStatus.BAD_REQUEST, 'An account restore token is required');
  const user = await tokenService.verifyAccountRestoreToken(token);
  const restoreRequest = await softDeleteService.requestRestore({
    type: 'user',
    id: user.id,
    actor: { id: user.id, role: user.role },
    reason: 'Verified email account restore request',
    requestId: req.id,
  });
  await Token.deleteMany({ token, type: tokenTypes.RESTORE_ACCOUNT });
  await auditService.recordAuditSafe({
    action: 'auth.account_restore_confirmed',
    resourceType: 'user',
    resourceId: user._id,
    actor: user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', request: restoreRequest });
});

const sendVerificationEmail = catchAsync(async (req, res) => {
  if (req.user.isEmailVerified) {
    return res.status(httpStatus.NO_CONTENT).send();
  }
  const rateContext = { account: req.user.email, ipAddress: req.ip };
  await authAbuseService.assertNotBlocked('verification-resend', rateContext);
  await authAbuseService.recordAttempt('verification-resend', rateContext);
  const verifyEmailToken = await tokenService.generateVerifyEmailToken(req.user);
  await authEmailService.enqueueVerificationEmail({ email: req.user.email, token: verifyEmailToken, userId: req.user._id });
  await auditService.recordAuditSafe({
    action: 'auth.verification_email_sent',
    resourceType: 'user',
    resourceId: req.user._id,
    actor: req.user,
    requestId: req.id,
  });
  return res.status(httpStatus.NO_CONTENT).send();
});

const verifyEmail = catchAsync(async (req, res) => {
  const token = req.body.token || req.query.token;
  if (!token) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'A verification token is required');
  }
  const user = await authService.verifyEmail(token);
  await auditService.recordAuditSafe({
    action: 'auth.email_verified',
    resourceType: 'user',
    resourceId: user._id,
    actor: user,
    requestId: req.id,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

/**
 * @desc      Change Password Controller
 * @param     { Object } req - Request object
 * @param     { Object } res - Response object
 * @property  { String } req.body.currentPassword - The user current password
 * @property  { String } req.body.password - The new user password
 * @property  { String } req.user.id - User ID
 * @returns   { JSON } - A JSON object representing the type and message
 */
const changePassword = catchAsync(async (req, res) => {
  const { currentPassword, password } = req.body;
  // 1) Calling reset password service
  await authService.passwordChange(currentPassword, password, req.user.id);
  await auditService.recordAuditSafe({
    action: 'auth.password_changed',
    resourceType: 'user',
    resourceId: req.user._id,
    actor: req.user,
    requestId: req.id,
  });

  // 2) If everything is OK, send data
  res.status(httpStatus.OK).json({ status: 'Ok', message: 'Password changed successfully' });
});

module.exports = {
  register,
  login,
  verifyMfa,
  getMfaStatus,
  setupMfa,
  confirmMfa,
  disableMfa,
  regenerateRecoveryCodes,
  logout,
  refreshTokens,
  forgotPassword,
  resetPassword,
  changePassword,
  requestAccountRestore,
  confirmAccountRestore,
  sendVerificationEmail,
  verifyEmail,
};
