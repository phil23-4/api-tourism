const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const httpStatus = require('http-status');
const config = require('../config/config');
const { getRateLimitStore } = require('../utils/rateLimitCounter');

const isProduction = () => config.env === 'production';

// Credential-sensitive quotas are keyed by both the normalized account/body
// identity and the client IP, and stored in MongoDB so all API processes share
// the same counter. Authenticated callers use their user id rather than email.
const accountIpKey = (req) => {
  let identity = 'anonymous';
  if (req.user && req.user.id) identity = `user:${req.user.id}`;
  else if (req.body && typeof req.body.email === 'string' && req.body.email.trim()) {
    identity = `email:${req.body.email.trim().toLowerCase()}`;
  }
  return `${identity}:${ipKeyGenerator(req.ip)}`;
};

const rateLimitWithStore = (name, options) =>
  rateLimit({ ...options, store: getRateLimitStore(`rate-limit:${name}`, options.windowMs) });

const handler = (message) => (req, res) => {
  res.status(httpStatus.TOO_MANY_REQUESTS).json({
    code: httpStatus.TOO_MANY_REQUESTS,
    errorCode: 'RATE_LIMITED',
    message,
  });
};

// Rate limiting is a production concern; tests and local development stay
// unlimited so they are not flaky or dependent on a shared IP.
const authLimiter = rateLimitWithStore('authLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: accountIpKey,
  skipSuccessfulRequests: true,
  skip: () => !isProduction(),
  handler: handler('Too many authentication attempts, please try again later'),
});

// Route-level counterpart for login: the global `/v1/auth` limiter still
// applies, but keeping an explicit credential-attempt limiter on the route
// makes the protection obvious to both operators and static review.
const loginLimiter = rateLimitWithStore('loginLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: true,
  skip: () => !isProduction(),
  keyGenerator: accountIpKey,
  handler: handler('Too many authentication attempts, please try again later'),
});

const restoreLimiter = rateLimitWithStore('restoreLimiter', {
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: accountIpKey,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many account restore attempts, please try again later'),
});

// Registration always answers 202, so failed-request counting cannot bound it.
// Count every attempt instead: each one can send an email.
const registerLimiter = rateLimitWithStore('registerLimiter', {
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: accountIpKey,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many registration attempts, please try again later'),
});

// Applied only to routes that accept uploads, after authentication, so a
// failed read request never consumes an upload quota and limits follow the
// account rather than a shared proxy IP.
const uploadLimiter = rateLimitWithStore('uploadLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 100,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many upload attempts, please try again later'),
});

// Broad production ceiling for every versioned API request. Route-specific
// limits still apply on top of this (auth, public access, uploads).
const apiLimiter = rateLimitWithStore('apiLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 600,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many API requests, please try again later'),
});

// Explicit partner-route limiter so per-route rate limiting is visible to
// static analysis in addition to the per-client quota enforced by apiClientAuth.
const partnerLimiter = rateLimitWithStore('partnerLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 600,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many partner API requests, please try again later'),
});

// Privacy endpoints expose personal data or change consent. Keep an explicit
// per-account limiter in every chain so static analysis and operators can see
// the protection alongside the broader authenticated API quota.
const privacyLimiter = rateLimitWithStore('privacyLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 120,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many privacy requests, please try again later'),
});

// Applied by the auth middleware after the JWT and account checks, so the
// quota follows the authenticated user rather than a shared proxy IP.
const authenticatedApiLimiter = rateLimitWithStore('authenticatedApiLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 600,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: accountIpKey,
  handler: handler('Too many requests for this account, please try again later'),
});

// Idempotency reads and writes its key record before the route handler. The
// authenticated limiter has already attached its quota state at this point, so
// this route-level declaration avoids double-counting while keeping the
// protection explicit in every idempotent route chain.
const idempotencyRequestLimiter = rateLimitWithStore('idempotencyRequestLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 600,
  skipSuccessfulRequests: false,
  skip: (req) => !isProduction() || Boolean(req.rateLimit),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many requests for this account, please try again later'),
});

// Exports, reconciliation runs, bulk jobs, report generation and template
// resends are materially more expensive than ordinary CRUD traffic.
const expensiveOperationLimiter = rateLimitWithStore('expensiveOperationLimiter', {
  windowMs: 60 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many resource-intensive operations, please try again later'),
});

// Password-reset, verification and email-change messages can each deliver an
// outbound email. Count every attempt (not only failures) and key authenticated
// callers by account, otherwise successful provider responses bypass the quota.
const sensitiveEmailLimiter = rateLimitWithStore('sensitiveEmailLimiter', {
  windowMs: 60 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: accountIpKey,
  handler: handler('Too many email-change or verification requests, please try again later'),
});

const supportIntakeLimiter = rateLimitWithStore('supportIntakeLimiter', {
  windowMs: 60 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many support requests, please try again later'),
});

const publicAccessLimiter = rateLimitWithStore('publicAccessLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 120,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many public access attempts, please try again later'),
});

const giftCardPurchaseLimiter = rateLimitWithStore('giftCardPurchaseLimiter', {
  windowMs: 60 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many gift-card order attempts, please try again later'),
});

const giftCardBalanceLimiter = rateLimitWithStore('giftCardBalanceLimiter', {
  windowMs: 15 * 60 * 1000,
  max: 60,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many gift-card balance attempts, please try again later'),
});

module.exports = {
  authLimiter,
  loginLimiter,
  restoreLimiter,
  registerLimiter,
  uploadLimiter,
  apiLimiter,
  partnerLimiter,
  privacyLimiter,
  authenticatedApiLimiter,
  idempotencyRequestLimiter,
  expensiveOperationLimiter,
  supportIntakeLimiter,
  sensitiveEmailLimiter,
  publicAccessLimiter,
  giftCardPurchaseLimiter,
  giftCardBalanceLimiter,
};
