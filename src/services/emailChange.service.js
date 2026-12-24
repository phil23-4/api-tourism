const httpStatus = require('http-status');
const { User, Token } = require('../models');
const { tokenTypes } = require('../config/tokens');
const ApiError = require('../utils/ApiError');
const { withTransaction } = require('../utils/transaction');
const tokenService = require('./token.service');
const authEmailService = require('./authEmail.service');
const mfaService = require('./mfa.service');

const normalizeEmail = (value) =>
  String(value || '')
    .trim()
    .toLowerCase();

const invalidEmailChangeToken = () =>
  new ApiError(httpStatus.UNAUTHORIZED, 'Email change link is invalid or expired', true, '', 'EMAIL_CHANGE_TOKEN_INVALID');

const pendingEmailView = (user) => ({
  pendingEmail: user.pendingEmail || null,
  requestedAt: user.pendingEmailRequestedAt || null,
  expiresAt: user.pendingEmailExpiresAt || null,
});

const assertEmailAvailable = async ({ user, newEmail }) => {
  if (newEmail === normalizeEmail(user.email)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Email address is unchanged', true, '', 'EMAIL_UNCHANGED');
  }
  if (await User.isEmailTaken(newEmail, user._id)) {
    throw new ApiError(httpStatus.CONFLICT, 'Email already taken', true, '', 'EMAIL_TAKEN');
  }
  const competingPending = await User.exists({
    _id: { $ne: user._id },
    pendingEmail: newEmail,
    pendingEmailExpiresAt: { $gt: new Date() },
  });
  if (competingPending) {
    throw new ApiError(httpStatus.CONFLICT, 'Email already taken', true, '', 'EMAIL_TAKEN');
  }
};

const issueEmailChange = async ({ user, newEmail, sessionId = null, reauthenticatedBy = 'password' }) => {
  const normalizedEmail = normalizeEmail(newEmail);
  await assertEmailAvailable({ user, newEmail: normalizedEmail });
  await Token.deleteMany({ user: user._id, type: tokenTypes.EMAIL_CHANGE });
  const generated = await tokenService.generateEmailChangeToken(user, normalizedEmail, sessionId);
  const requestedAt = new Date();
  const updated = await User.findOneAndUpdate(
    { _id: user._id, email: user.email },
    {
      $set: {
        pendingEmail: normalizedEmail,
        pendingEmailRequestedAt: requestedAt,
        pendingEmailExpiresAt: generated.expires,
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    await Token.deleteOne({ _id: generated.tokenId });
    throw new ApiError(httpStatus.CONFLICT, 'User email changed concurrently', true, '', 'EMAIL_CHANGE_CONFLICT');
  }

  await Promise.all([
    authEmailService.enqueueEmailChangeVerificationEmail({
      email: normalizedEmail,
      token: generated.token,
      userId: user._id,
    }),
    authEmailService.enqueueEmailChangeNoticeEmail({
      email: user.email,
      pendingEmail: normalizedEmail,
      userId: user._id,
      dedupeKey: `auth:email-change-notice:${authEmailService.tokenFingerprint(generated.token)}`,
    }),
  ]);

  return {
    user: updated,
    pendingEmail: normalizedEmail,
    requestedAt,
    expiresAt: generated.expires,
    reauthenticatedBy,
  };
};

/**
 * Request a change of the caller's own email. The canonical email and
 * verification state stay unchanged until the link at the proposed address is
 * consumed. Changing email requires the current password and, when enrolled,
 * a current MFA factor.
 */
const requestSelfServiceEmailChange = async ({ user, newEmail, currentPassword, mfaCode, sessionId = null }) => {
  const reauth = await mfaService.verifyReauthentication({
    user,
    password: currentPassword,
    code: mfaCode,
  });
  return issueEmailChange({
    user,
    newEmail,
    sessionId,
    reauthenticatedBy: reauth.method,
  });
};

/**
 * Privileged, explicitly audited request path for an administrator. The admin's
 * own password (and MFA when enabled) is required; the proposed address still
 * has to consume its verification link before it becomes canonical.
 */
const requestAdminEmailChange = async ({ targetUser, actor, newEmail, currentPassword, mfaCode, sessionId = null }) => {
  const reauth = await mfaService.verifyReauthentication({
    user: actor,
    password: currentPassword,
    code: mfaCode,
  });
  return issueEmailChange({
    user: targetUser,
    newEmail,
    sessionId,
    reauthenticatedBy: reauth.method,
  });
};

const getPendingEmailChange = (user) => pendingEmailView(user);

/**
 * Cancel a pending email change. This is deliberately idempotent: clearing an
 * already absent pending request is a successful no-op.
 */
const cancelEmailChange = async ({ user }) => {
  const pendingEmail = user.pendingEmail || null;
  const tokenResult = await Token.deleteMany({ user: user._id, type: tokenTypes.EMAIL_CHANGE });
  const updated = await User.findByIdAndUpdate(
    user._id,
    {
      $set: {
        pendingEmail: null,
        pendingEmailRequestedAt: null,
        pendingEmailExpiresAt: null,
      },
    },
    { returnDocument: 'after' }
  );
  return {
    user: updated,
    pendingEmail,
    cleared: Boolean(pendingEmail),
    tokensRevoked: tokenResult.deletedCount || 0,
  };
};

/**
 * Consume the single-use email-change token and atomically promote the pending
 * email. Canonical email, verification, token expiry and session revocation
 * are committed together; an email collision rolls the token consumption back.
 */
const confirmEmailChange = async (token) => {
  let verification;
  try {
    verification = await tokenService.verifyEmailChangeToken(token);
  } catch (error) {
    throw invalidEmailChangeToken();
  }
  const { payload, tokenDoc } = verification;
  const user = await User.findById(payload.sub);
  if (!user) throw invalidEmailChangeToken();
  if (!tokenService.isTokenPasswordCurrent(token, user)) throw invalidEmailChangeToken();

  const pendingEmail = normalizeEmail(user.pendingEmail);
  if (!pendingEmail || pendingEmail !== normalizeEmail(payload.email)) throw invalidEmailChangeToken();
  if (!user.pendingEmailExpiresAt || user.pendingEmailExpiresAt <= new Date()) throw invalidEmailChangeToken();
  if (await User.isEmailTaken(pendingEmail, user._id)) {
    throw new ApiError(httpStatus.CONFLICT, 'Email already taken', true, '', 'EMAIL_TAKEN');
  }

  const previousEmail = user.email;
  const now = new Date();
  let outcome;
  try {
    outcome = await withTransaction(async (session) => {
      const consumed = await Token.findOneAndDelete(
        { _id: tokenDoc._id, user: user._id, type: tokenTypes.EMAIL_CHANGE, blacklisted: false },
        { session }
      );
      if (!consumed) throw invalidEmailChangeToken();

      const updated = await User.findOneAndUpdate(
        {
          _id: user._id,
          pendingEmail,
          pendingEmailExpiresAt: { $gt: now },
        },
        {
          $set: {
            email: pendingEmail,
            isEmailVerified: true,
            pendingEmail: null,
            pendingEmailRequestedAt: null,
            pendingEmailExpiresAt: null,
          },
        },
        { returnDocument: 'after', session }
      );
      if (!updated) throw invalidEmailChangeToken();

      await Token.deleteMany(
        {
          user: user._id,
          type: { $in: [tokenTypes.VERIFY_EMAIL, tokenTypes.RESET_PASSWORD, tokenTypes.EMAIL_CHANGE] },
        },
        { session }
      );
      const sessionFilter = { user: user._id, type: tokenTypes.REFRESH };
      if (payload.sid) sessionFilter._id = { $ne: payload.sid };
      const revoked = await Token.deleteMany(sessionFilter, { session });
      return { user: updated, sessionsRevoked: revoked.deletedCount || 0 };
    });
  } catch (error) {
    if (error && error.code === 11000) {
      throw new ApiError(httpStatus.CONFLICT, 'Email already taken', true, '', 'EMAIL_TAKEN');
    }
    throw error;
  }

  return {
    ...outcome,
    previousEmail,
  };
};

module.exports = {
  requestSelfServiceEmailChange,
  requestAdminEmailChange,
  getPendingEmailChange,
  cancelEmailChange,
  confirmEmailChange,
};
