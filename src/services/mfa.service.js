const crypto = require('crypto');
const httpStatus = require('http-status');
const { User, MfaCredential, MfaChallenge } = require('../models');
const ApiError = require('../utils/ApiError');
const { encryptSecret, decryptSecret } = require('../utils/secretBox');
const {
  generateTotpSecret,
  verifyTotp,
  totpUri,
  generateRecoveryCodes,
  hashRecoveryCode,
  matchRecoveryCode,
} = require('../utils/mfa');
const securityPolicyService = require('./securityPolicy.service');
const authAbuseService = require('./authAbuse.service');
const auditService = require('./audit.service');

const SETUP_TTL_MS = 10 * 60 * 1000;

const invalidCode = () => new ApiError(httpStatus.UNAUTHORIZED, 'Invalid authentication code', true, '', 'MFA_CODE_INVALID');

const invalidChallenge = () =>
  new ApiError(httpStatus.UNAUTHORIZED, 'MFA challenge is invalid or expired', true, '', 'MFA_CHALLENGE_INVALID');

const challengeHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

const getCredential = async (userId, { secrets = false } = {}) => {
  const query = MfaCredential.findOne({ user: userId });
  if (secrets) query.select('+secret +pendingSecret +recoveryCodeHashes');
  return query;
};

const requirePassword = async (userId, password) => {
  const user = await User.findById(userId).select('+password');
  if (!user || !(await user.isPasswordMatch(password))) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Incorrect password', true, '', 'INVALID_PASSWORD');
  }
  return user;
};

const auditMfa = ({ action, user, requestId = null, metadata = {} }) =>
  auditService.recordAuditSafe({
    action,
    resourceType: 'user',
    resourceId: user._id || user.id,
    actor: user,
    requestId,
    metadata,
  });

const getStatus = async (userId) => {
  const credential = await getCredential(userId, { secrets: true });
  if (!credential || !credential.enabled) {
    return { enabled: false, recoveryCodesRemaining: 0, confirmedAt: null };
  }
  return {
    enabled: true,
    recoveryCodesRemaining: (credential.recoveryCodeHashes || []).length,
    confirmedAt: credential.confirmedAt || null,
  };
};

const startSetup = async ({ user, password }) => {
  await requirePassword(user._id || user.id, password);
  const existing = await getCredential(user._id || user.id);
  if (existing && existing.enabled) {
    throw new ApiError(httpStatus.CONFLICT, 'MFA is already enabled', true, '', 'MFA_ALREADY_ENABLED');
  }
  const secret = generateTotpSecret();
  const pendingExpiresAt = new Date(Date.now() + SETUP_TTL_MS);
  await MfaCredential.findOneAndUpdate(
    { user: user._id || user.id },
    {
      $set: {
        pendingSecret: encryptSecret(secret),
        pendingExpiresAt,
        enabled: false,
        secret: null,
        recoveryCodeHashes: [],
        lastUsedStep: null,
        confirmedAt: null,
        disabledAt: null,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  return {
    secret,
    otpauthUrl: totpUri({ secret, accountName: user.email }),
    expiresAt: pendingExpiresAt,
  };
};

const confirmSetup = async ({ user, code, context = {}, requestId = null }) => {
  const userId = user._id || user.id;
  const credential = await getCredential(userId, { secrets: true });
  if (!credential) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Start MFA setup first', true, '', 'MFA_SETUP_REQUIRED');
  }
  if (credential.enabled) {
    throw new ApiError(httpStatus.CONFLICT, 'MFA is already enabled', true, '', 'MFA_ALREADY_ENABLED');
  }
  if (!credential.pendingSecret || !credential.pendingExpiresAt || credential.pendingExpiresAt <= new Date()) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'MFA setup has expired; start setup again', true, '', 'MFA_SETUP_EXPIRED');
  }
  let matchedStep = null;
  try {
    matchedStep = verifyTotp(decryptSecret(credential.pendingSecret), code);
  } catch (error) {
    matchedStep = null;
  }
  if (matchedStep === null) throw invalidCode();

  const recoveryCodes = generateRecoveryCodes();
  const recoveryCodeHashes = recoveryCodes.map(hashRecoveryCode);
  const updated = await MfaCredential.findOneAndUpdate(
    { _id: credential._id, enabled: false },
    {
      $set: {
        secret: credential.pendingSecret,
        pendingSecret: null,
        pendingExpiresAt: null,
        enabled: true,
        recoveryCodeHashes,
        recoveryCodesGeneratedAt: new Date(),
        confirmedAt: new Date(),
        lastUsedStep: null,
        disabledAt: null,
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) {
    throw new ApiError(httpStatus.CONFLICT, 'MFA setup changed concurrently', true, '', 'MFA_SETUP_CONFLICT');
  }
  await auditMfa({ action: 'security.mfa_enabled', user, requestId, metadata: { recoveryCodes: recoveryCodes.length } });
  await authAbuseService.clear('mfa-challenge', { account: user.email, ipAddress: context.ipAddress });
  await authAbuseService.clear('mfa-verify', { account: user.email, ipAddress: context.ipAddress });
  return { recoveryCodes };
};

const verifySecondFactor = async (userId, code) => {
  const credential = await getCredential(userId, { secrets: true });
  if (!credential || !credential.enabled) {
    throw new ApiError(httpStatus.CONFLICT, 'MFA is not enabled', true, '', 'MFA_NOT_ENABLED');
  }
  if (/^\d{6}$/.test(String(code || '').trim())) {
    let matchedStep = null;
    try {
      matchedStep = verifyTotp(decryptSecret(credential.secret), code);
    } catch (error) {
      matchedStep = null;
    }
    if (matchedStep === null) throw invalidCode();
    const updated = await MfaCredential.findOneAndUpdate(
      {
        _id: credential._id,
        enabled: true,
        $or: [{ lastUsedStep: null }, { lastUsedStep: { $lt: matchedStep } }],
      },
      { $set: { lastUsedStep: matchedStep } },
      { returnDocument: 'after' }
    );
    if (!updated) throw invalidCode();
    return { method: 'totp' };
  }

  const matchedHash = matchRecoveryCode(code, credential.recoveryCodeHashes || []);
  if (!matchedHash) throw invalidCode();
  const updated = await MfaCredential.findOneAndUpdate(
    { _id: credential._id, enabled: true, recoveryCodeHashes: matchedHash },
    { $pull: { recoveryCodeHashes: matchedHash } },
    { returnDocument: 'after' }
  );
  if (!updated) throw invalidCode();
  return { method: 'recovery' };
};

/**
 * Re-authenticate a signed-in user for a sensitive action: current password is
 * always required, and a second factor is required when MFA is enabled.
 */
const verifyReauthentication = async ({ user, password, code }) => {
  const userId = user._id || user.id;
  await requirePassword(userId, password);
  const status = await getStatus(userId);
  if (!status.enabled) return { method: 'password' };
  if (!code) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'An authentication code is required', true, '', 'MFA_CODE_REQUIRED');
  }
  return verifySecondFactor(userId, code);
};

const createLoginChallenge = async ({ user, context = {}, requestId = null }) => {
  const credential = await getCredential(user._id || user.id);
  if (!credential || !credential.enabled) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'MFA is not enabled for this account', true, '', 'MFA_NOT_ENABLED');
  }
  const rateContext = { account: user.email, ipAddress: context.ipAddress };
  await authAbuseService.assertNotBlocked('mfa-challenge', rateContext);
  await authAbuseService.assertNotBlocked('mfa-verify', rateContext);
  const blockedFor = await authAbuseService.recordAttempt('mfa-challenge', rateContext);
  if (blockedFor) await authAbuseService.assertNotBlocked('mfa-challenge', rateContext);
  const policy = await securityPolicyService.getMfaPolicy();
  const now = new Date();
  await MfaChallenge.updateMany(
    { user: user._id || user.id, consumedAt: null },
    { $set: { consumedAt: now, consumedReason: 'superseded' } }
  );
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + policy.challengeExpiryMinutes * 60 * 1000);
  await MfaChallenge.create({
    user: user._id || user.id,
    tokenHash: challengeHash(token),
    maxAttempts: policy.maxAttempts,
    expiresAt,
    ipAddress: context.ipAddress || null,
    userAgent: context.userAgent || null,
  });
  await auditMfa({
    action: 'security.mfa_challenge_created',
    user,
    requestId,
    metadata: { expiresAt },
  });
  return { mfaToken: token, expiresAt };
};

const verifyLoginChallenge = async ({ mfaToken, code, context = {}, requestId = null }) => {
  const now = new Date();
  const challenge = await MfaChallenge.findOne({ tokenHash: challengeHash(mfaToken) });
  if (!challenge || challenge.consumedAt || challenge.expiresAt <= now) throw invalidChallenge();
  const user = await User.findById(challenge.user);
  if (!user) throw invalidChallenge();
  const rateContext = { account: user.email, ipAddress: context.ipAddress };
  await authAbuseService.assertNotBlocked('mfa-challenge', rateContext);
  await authAbuseService.assertNotBlocked('mfa-verify', rateContext);
  if (challenge.attempts >= challenge.maxAttempts) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Too many invalid MFA attempts', true, '', 'MFA_CHALLENGE_EXHAUSTED');
  }

  let result;
  try {
    result = await verifySecondFactor(user._id, code);
  } catch (error) {
    await authAbuseService.recordAttempt('mfa-verify', rateContext);
    await MfaChallenge.updateOne(
      { _id: challenge._id, consumedAt: null, attempts: { $lt: challenge.maxAttempts } },
      { $inc: { attempts: 1 } }
    );
    await auditMfa({
      action: 'security.mfa_challenge_failed',
      user,
      requestId,
      metadata: { attempts: challenge.attempts + 1, challengeId: String(challenge._id) },
    });
    throw invalidCode();
  }

  const consumed = await MfaChallenge.findOneAndUpdate(
    { _id: challenge._id, consumedAt: null, expiresAt: { $gt: now } },
    { $set: { consumedAt: now, consumedReason: 'verified' } },
    { returnDocument: 'after' }
  );
  if (!consumed) throw invalidChallenge();
  await authAbuseService.clear('mfa-challenge', rateContext);
  await authAbuseService.clear('mfa-verify', rateContext);
  if (result.method === 'recovery') {
    await auditMfa({
      action: 'security.mfa_recovery_code_used',
      user,
      requestId,
      metadata: { remainingRecoveryCodes: Math.max(0, (await getStatus(user._id)).recoveryCodesRemaining) },
    });
  }
  return { user, method: result.method };
};

const disable = async ({ user, password, code, context = {}, requestId = null }) => {
  await requirePassword(user._id || user.id, password);
  const policy = await securityPolicyService.getPolicy();
  if (policy.mfa.requiredRoles.includes(user.role)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'MFA is required for this role by the security policy',
      true,
      '',
      'MFA_REQUIRED_BY_POLICY'
    );
  }
  const credential = await getCredential(user._id || user.id);
  if (!credential || !credential.enabled) {
    throw new ApiError(httpStatus.CONFLICT, 'MFA is not enabled', true, '', 'MFA_NOT_ENABLED');
  }
  const result = await verifySecondFactor(user._id || user.id, code);
  await MfaCredential.deleteOne({ _id: credential._id });
  await MfaChallenge.updateMany(
    { user: user._id || user.id, consumedAt: null },
    { $set: { consumedAt: new Date(), consumedReason: 'mfa-disabled' } }
  );
  await auditMfa({
    action: 'security.mfa_disabled',
    user,
    requestId,
    metadata: { method: result.method },
  });
  await authAbuseService.clear('mfa-challenge', { account: user.email, ipAddress: context.ipAddress });
  await authAbuseService.clear('mfa-verify', { account: user.email, ipAddress: context.ipAddress });
  return result;
};

const regenerateRecoveryCodes = async ({ user, password, code, requestId = null }) => {
  await requirePassword(user._id || user.id, password);
  const result = await verifySecondFactor(user._id || user.id, code);
  const recoveryCodes = generateRecoveryCodes();
  const recoveryCodeHashes = recoveryCodes.map(hashRecoveryCode);
  const updated = await MfaCredential.findOneAndUpdate(
    { user: user._id || user.id, enabled: true },
    { $set: { recoveryCodeHashes, recoveryCodesGeneratedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    throw new ApiError(httpStatus.CONFLICT, 'MFA is not enabled', true, '', 'MFA_NOT_ENABLED');
  }
  await auditMfa({
    action: 'security.mfa_recovery_codes_regenerated',
    user,
    requestId,
    metadata: { method: result.method, recoveryCodes: recoveryCodes.length },
  });
  return { recoveryCodes };
};

module.exports = {
  getStatus,
  verifyReauthentication,
  startSetup,
  confirmSetup,
  createLoginChallenge,
  verifyLoginChallenge,
  disable,
  regenerateRecoveryCodes,
};
