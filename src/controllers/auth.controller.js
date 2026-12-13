const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const logger = require('../config/logger');
const { authService, userService, tokenService, emailService, softDeleteService } = require('../services');
const { Token } = require('../models');
const { tokenTypes } = require('../config/tokens');

// Registration answers identically whether or not the email is already in use;
// a response that differs would let an attacker enumerate accounts.
const REGISTER_ACCEPTED = Object.freeze({
  status: 'success',
  message: 'Check your inbox for the next steps.',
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
    if (token) await emailService.sendAccountRestoreEmail(user.email, token);
    return;
  }

  // Deactivated accounts cannot sign in or be restored through registration.
  if (user.active === false) return;

  if (!user.isEmailVerified) {
    const token = await tokenService.generateVerifyEmailToken(user);
    await emailService.sendVerificationEmail(user.email, token);
    return;
  }

  const token = await tokenService.generateResetPasswordToken(user.email);
  if (token) await emailService.sendAccountExistsEmail(user.email, token);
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
    await notifyRegistration(existing);
  } else {
    try {
      const user = await userService.createUser(req.body);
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
  const user = await authService.loginUserWithEmailAndPassword(email, password);
  const tokens = await tokenService.generateAuthTokens(user);
  res.send({ user, tokens });
});

const logout = catchAsync(async (req, res) => {
  await authService.logout(req.body.refreshToken);
  res.status(httpStatus.NO_CONTENT).send();
});

const refreshTokens = catchAsync(async (req, res) => {
  const tokens = await authService.refreshAuth(req.body.refreshToken);
  res.send({ ...tokens });
});

const forgotPassword = catchAsync(async (req, res) => {
  const resetPasswordToken = await tokenService.generateResetPasswordToken(req.body.email);
  // Always return 204: revealing whether the email exists enables account enumeration.
  if (resetPasswordToken) {
    await emailService.sendResetPasswordEmail(req.body.email, resetPasswordToken);
  }
  res.status(httpStatus.NO_CONTENT).send();
});

const resetPassword = catchAsync(async (req, res) => {
  const token = req.body.token || req.query.token;
  if (!token) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'A reset password token is required');
  }
  await authService.resetPassword(token, req.body.password);
  res.status(httpStatus.NO_CONTENT).send();
});

const requestAccountRestore = catchAsync(async (req, res) => {
  const token = await tokenService.generateAccountRestoreToken(req.body.email);
  if (token) {
    await emailService.sendAccountRestoreEmail(req.body.email, token);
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
  res.status(httpStatus.CREATED).json({ status: 'success', request: restoreRequest });
});

const sendVerificationEmail = catchAsync(async (req, res) => {
  if (req.user.isEmailVerified) {
    return res.status(httpStatus.NO_CONTENT).send();
  }
  const verifyEmailToken = await tokenService.generateVerifyEmailToken(req.user);
  await emailService.sendVerificationEmail(req.user.email, verifyEmailToken);
  return res.status(httpStatus.NO_CONTENT).send();
});

const verifyEmail = catchAsync(async (req, res) => {
  const token = req.body.token || req.query.token;
  if (!token) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'A verification token is required');
  }
  await authService.verifyEmail(token);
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

  // 2) If everything is OK, send data
  res.status(httpStatus.OK).json({ status: 'Ok', message: 'Password changed successfully' });
});

module.exports = {
  register,
  login,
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
