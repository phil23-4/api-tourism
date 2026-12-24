const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const httpStatus = require('http-status');
const config = require('../config/config');

const isProduction = () => config.env === 'production';

const handler = (message) => (req, res) => {
  res.status(httpStatus.TOO_MANY_REQUESTS).json({
    code: httpStatus.TOO_MANY_REQUESTS,
    errorCode: 'RATE_LIMITED',
    message,
  });
};

// Rate limiting is a production concern; tests and local development stay
// unlimited so they are not flaky or dependent on a shared IP.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: true,
  skip: () => !isProduction(),
  handler: handler('Too many authentication attempts, please try again later'),
});

const restoreLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many account restore attempts, please try again later'),
});

// Registration always answers 202, so failed-request counting cannot bound it.
// Count every attempt instead: each one can send an email.
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many registration attempts, please try again later'),
});

// Applied only to routes that accept uploads, after authentication, so a
// failed read request never consumes an upload quota and limits follow the
// account rather than a shared proxy IP.
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many upload attempts, please try again later'),
});

// Broad production ceiling for every versioned API request. Route-specific
// limits still apply on top of this (auth, public access, uploads).
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many API requests, please try again later'),
});

// Applied by the auth middleware after the JWT and account checks, so the
// quota follows the authenticated user rather than a shared proxy IP.
const authenticatedApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many requests for this account, please try again later'),
});

// Idempotency reads and writes its key record before the route handler. The
// authenticated limiter has already attached its quota state at this point, so
// this route-level declaration avoids double-counting while keeping the
// protection explicit in every idempotent route chain.
const idempotencyRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  skipSuccessfulRequests: false,
  skip: (req) => !isProduction() || Boolean(req.rateLimit),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many requests for this account, please try again later'),
});

// Exports, reconciliation runs, bulk jobs, report generation and template
// resends are materially more expensive than ordinary CRUD traffic.
const expensiveOperationLimiter = rateLimit({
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
const sensitiveEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),
  handler: handler('Too many email-change or verification requests, please try again later'),
});

const supportIntakeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many support requests, please try again later'),
});

const publicAccessLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many public access attempts, please try again later'),
});

const giftCardPurchaseLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many gift-card order attempts, please try again later'),
});

const giftCardBalanceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  skipSuccessfulRequests: false,
  skip: () => !isProduction(),
  handler: handler('Too many gift-card balance attempts, please try again later'),
});

module.exports = {
  authLimiter,
  restoreLimiter,
  registerLimiter,
  uploadLimiter,
  apiLimiter,
  authenticatedApiLimiter,
  idempotencyRequestLimiter,
  expensiveOperationLimiter,
  supportIntakeLimiter,
  sensitiveEmailLimiter,
  publicAccessLimiter,
  giftCardPurchaseLimiter,
  giftCardBalanceLimiter,
};
