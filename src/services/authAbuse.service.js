/* eslint-disable no-await-in-loop, no-restricted-syntax */
const crypto = require('crypto');
const httpStatus = require('http-status');
const { ipKeyGenerator } = require('express-rate-limit');
const { AuthThrottle } = require('../models');
const ApiError = require('../utils/ApiError');

const STATE_TTL_MS = 24 * 60 * 60 * 1000;

const POLICIES = {
  login: { threshold: 5, baseMs: 30 * 1000, maxMs: 60 * 60 * 1000 },
  'mfa-challenge': { threshold: 10, baseMs: 60 * 1000, maxMs: 60 * 60 * 1000 },
  'mfa-verify': { threshold: 5, baseMs: 30 * 1000, maxMs: 60 * 60 * 1000 },
  'forgot-password': { threshold: 5, baseMs: 60 * 1000, maxMs: 24 * 60 * 60 * 1000 },
  'verification-resend': { threshold: 5, baseMs: 60 * 1000, maxMs: 24 * 60 * 60 * 1000 },
};

const normalizeAccount = (account) =>
  String(account || '')
    .trim()
    .toLowerCase();

const THROTTLE_KEY_HMAC = 'zim-tourism-auth-abuse-keys-v1';
const hashKey = (value) => crypto.createHmac('sha256', THROTTLE_KEY_HMAC).update(String(value)).digest('hex');

// Store hashed identifiers so throttle documents contain no raw email/IP PII
// and every query value is a fixed-length digest rather than request text.
const keysFor = ({ account, ipAddress }) => {
  const keys = new Set();
  const normalizedAccount = normalizeAccount(account);
  if (normalizedAccount) keys.add(hashKey(`account:${normalizedAccount}`));
  if (ipAddress) keys.add(hashKey(`ip:${ipKeyGenerator(String(ipAddress))}`));
  return [...keys];
};

const throttled = (retryAfterSeconds) => {
  const error = new ApiError(
    httpStatus.TOO_MANY_REQUESTS,
    'Too many authentication attempts; try again later',
    true,
    '',
    'RATE_LIMITED'
  );
  error.retryAfterSeconds = retryAfterSeconds;
  error.details = { retryAfterSeconds };
  return error;
};

const policyFor = (scope) => {
  const policy = POLICIES[scope];
  if (!policy) throw new Error(`Unknown auth abuse scope: ${scope}`);
  return policy;
};

/**
 * Throw a 429 with a retry hint when either the account or IP key is currently
 * in an exponential backoff period.
 */
const assertNotBlocked = async (scope, identifiers) => {
  const keys = keysFor(identifiers);
  if (!keys.length) return;
  const now = new Date();
  const blocked = await AuthThrottle.findOne({
    scope,
    key: { $in: keys },
    blockedUntil: { $gt: now },
  })
    .sort({ blockedUntil: -1 })
    .select('blockedUntil')
    .lean();
  if (!blocked) return;
  const retryAfterSeconds = Math.max(1, Math.ceil((blocked.blockedUntil.getTime() - now.getTime()) / 1000));
  throw throttled(retryAfterSeconds);
};

const recordKey = async (scope, key, now) => {
  const policy = policyFor(scope);
  let state;
  try {
    state = await AuthThrottle.findOneAndUpdate(
      { scope, key },
      {
        $inc: { failures: 1 },
        $set: { lastFailureAt: now, expiresAt: new Date(now.getTime() + STATE_TTL_MS) },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    state = await AuthThrottle.findOneAndUpdate(
      { scope, key },
      {
        $inc: { failures: 1 },
        $set: { lastFailureAt: now, expiresAt: new Date(now.getTime() + STATE_TTL_MS) },
      },
      { returnDocument: 'after' }
    );
  }
  if (state.failures >= policy.threshold) {
    const exponent = Math.min(state.failures - policy.threshold, 10);
    const delayMs = Math.min(policy.maxMs, policy.baseMs * 2 ** exponent);
    const blockedUntil = new Date(now.getTime() + delayMs);
    await AuthThrottle.updateOne({ _id: state._id }, { $max: { blockedUntil } });
    return blockedUntil;
  }
  return null;
};

/**
 * Record one failed attempt (or one counted email/resend attempt) for both the
 * normalized account and IP. State persists across requests and processes.
 * Returns the longest active block duration created, if any.
 */
const recordAttempt = async (scope, identifiers) => {
  const keys = keysFor(identifiers);
  if (!keys.length) return 0;
  const now = new Date();
  let blockedUntil = null;
  for (const key of keys) {
    const result = await recordKey(scope, key, now);
    if (result && (!blockedUntil || result > blockedUntil)) blockedUntil = result;
  }
  return blockedUntil ? Math.max(1, Math.ceil((blockedUntil.getTime() - now.getTime()) / 1000)) : 0;
};

/** Clear consecutive failures after a successful credential check. */
const clear = async (scope, identifiers) => {
  const keys = keysFor(identifiers);
  if (!keys.length) return 0;
  const result = await AuthThrottle.deleteMany({ scope, key: { $in: keys } });
  return result.deletedCount || 0;
};

const getState = (scope, identifiers) => AuthThrottle.find({ scope, key: { $in: keysFor(identifiers) } }).lean();

module.exports = { POLICIES, assertNotBlocked, recordAttempt, clear, getState, normalizeAccount };
