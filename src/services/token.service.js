const crypto = require('crypto');
const httpStatus = require('http-status');
const jwt = require('jsonwebtoken');
const moment = require('moment');
const mongoose = require('mongoose');
const config = require('../config/config');
const ApiError = require('../utils/ApiError');
const userService = require('./user.service');
const securityPolicyService = require('./securityPolicy.service');
const { Token, User } = require('../models');
const { tokenTypes } = require('../config/tokens');
const cache = require('../utils/cache');

const getSignOptions = () => {
  const options = { algorithm: 'HS256' };
  if (config.jwt.issuer) options.issuer = config.jwt.issuer;
  if (config.jwt.audience) options.audience = config.jwt.audience;
  return options;
};

const getVerifyOptions = () => {
  const options = { algorithms: ['HS256'] };
  if (config.jwt.issuer) options.issuer = config.jwt.issuer;
  if (config.jwt.audience) options.audience = config.jwt.audience;
  return options;
};

/**
 * Generate token
 * @param {ObjectId} userId
 * @param {Moment} expires
 * @param {string} type
 * @param {string} [secret]
 * @param {Date} [passwordChangedAt]
 * @param {Object} [extraClaims] - Additional JWT claims (for example the session id)
 * @returns {string}
 */
const generateToken = (userId, expires, type, secret = config.jwt.secret, passwordChangedAt, extraClaims = {}) => {
  const payload = {
    sub: userId,
    iat: moment().unix(),
    exp: expires.unix(),
    type,
    jti: crypto.randomUUID(),
    pwdAt: passwordChangedAt ? new Date(passwordChangedAt).getTime() : 0,
    ...extraClaims,
  };
  return jwt.sign(payload, secret, getSignOptions());
};

/**
 * Save a token
 * @param {string} token
 * @param {ObjectId} userId
 * @param {Moment} expires
 * @param {string} type
 * @param {boolean} [blacklisted]
 * @param {Object} [extra] - Additional session fields (userAgent, ipAddress, lastUsedAt)
 * @returns {Promise<Token>}
 */
const saveToken = async (token, userId, expires, type, blacklisted = false, extra = {}) => {
  const tokenDoc = await Token.create({
    token,
    user: userId,
    expires: expires.toDate(),
    type,
    blacklisted,
    ...extra,
  });
  return tokenDoc;
};

/**
 * Verify token and return token doc (or throw an error if it is not valid)
 * @param {string} token
 * @param {string} type
 * @returns {Promise<Token>}
 */
const verifyToken = async (token, type) => {
  const payload = jwt.verify(token, config.jwt.secret, getVerifyOptions());
  const tokenDoc = await Token.findOne({ token, type, user: payload.sub, blacklisted: false });
  if (!tokenDoc) {
    throw new Error('Token not found');
  }
  return tokenDoc;
};

/**
 * Find the active single-use token row for a signed, unexpired token. Unlike
 * verifyToken this returns null for a missing, expired, wrong-type, or
 * already-consumed token instead of throwing, so delivery workers can drop
 * stale links before sending them. Database errors still propagate.
 * @param {string} token
 * @param {string} type
 * @returns {Promise<Token|null>}
 */
const findUsableToken = async (token, type) => {
  if (!token || !type) return null;
  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret, getVerifyOptions());
  } catch (error) {
    return null;
  }
  return Token.findOne({ token, type, user: payload.sub, blacklisted: false });
};

/**
 * Return true when a token was issued for the user's current password.
 * Legacy tokens without a pwdAt claim are allowed through; they are still
 * subject to the refresh-token deletion that happens on password change.
 * @param {string} token
 * @param {User} user
 * @returns {boolean}
 */
const isTokenPasswordCurrent = (token, user) => {
  const payload = jwt.decode(token);
  if (!payload || payload.pwdAt === undefined) {
    return true;
  }
  const currentPasswordChangedAt = user.passwordChangedAt ? new Date(user.passwordChangedAt).getTime() : 0;
  return payload.pwdAt === currentPasswordChangedAt;
};

const ROTATION_HISTORY_LIMIT = 10;

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const buildAuthTokens = (user, sessionId, sessionPolicy) => {
  const accessTokenExpires = moment().add(sessionPolicy.accessTokenMinutes, 'minutes');
  const refreshTokenExpires = moment().add(sessionPolicy.refreshTokenDays, 'days');
  const sid = sessionId.toString();
  const accessToken = generateToken(user.id, accessTokenExpires, tokenTypes.ACCESS, undefined, user.passwordChangedAt, {
    sid,
  });
  const refreshToken = generateToken(user.id, refreshTokenExpires, tokenTypes.REFRESH, undefined, user.passwordChangedAt, {
    sid,
  });
  return {
    tokens: {
      access: { token: accessToken, expires: accessTokenExpires.toDate() },
      refresh: { token: refreshToken, expires: refreshTokenExpires.toDate() },
    },
    refreshExpires: refreshTokenExpires,
  };
};

const enforceMaxActiveSessions = async (userId, sessionId, sessionPolicy) => {
  if (sessionPolicy.maxActiveSessions <= 0) return;
  const activeSessions = await Token.find({
    user: userId,
    type: tokenTypes.REFRESH,
    expires: { $gt: new Date() },
  })
    .sort({ lastUsedAt: -1, createdAt: -1 })
    .select('_id')
    .lean();
  const keepOthers = Math.max(0, sessionPolicy.maxActiveSessions - 1);
  const stale = activeSessions
    .filter((active) => String(active._id) !== String(sessionId))
    .slice(keepOthers)
    .map((active) => active._id);
  if (stale.length) {
    await Token.deleteMany({ _id: { $in: stale }, user: userId, type: tokenTypes.REFRESH });
  }
};

/**
 * Create a new refresh-token session and its access token. This is the login /
 * MFA-completion path: only here is a session row created.
 * @param {User} user
 * @param {Object} [context] - Session context (userAgent, ipAddress)
 * @returns {Promise<Object>}
 */
const generateAuthTokens = async (user, context = {}) => {
  const sessionPolicy = await securityPolicyService.getSessionPolicy();
  const sessionId = new mongoose.Types.ObjectId();
  const { tokens, refreshExpires } = buildAuthTokens(user, sessionId, sessionPolicy);
  await Token.create({
    _id: sessionId,
    token: tokens.refresh.token,
    user: user.id,
    expires: refreshExpires.toDate(),
    type: tokenTypes.REFRESH,
    blacklisted: false,
    userAgent: context.userAgent || null,
    ipAddress: context.ipAddress || null,
    lastUsedAt: new Date(),
  });
  await enforceMaxActiveSessions(user.id, sessionId, sessionPolicy);
  await cache.del(`sessions:${String(user.id)}`);
  return tokens;
};

/**
 * Verify a refresh JWT without treating a missing row as invalid yet. The
 * caller uses the signed payload to tell a revoked/reused family apart from a
 * session row that was concurrently deleted.
 * @param {string} refreshToken
 * @returns {Object}
 */
const verifyRefreshToken = (refreshToken) => {
  const payload = jwt.verify(refreshToken, config.jwt.secret, getVerifyOptions());
  if (payload.type !== tokenTypes.REFRESH || !payload.sub) throw new Error('Invalid refresh token');
  return payload;
};

const tokensMatch = (storedToken, presentedToken) => {
  if (typeof storedToken !== 'string' || typeof presentedToken !== 'string') return false;
  const stored = Buffer.from(storedToken);
  const presented = Buffer.from(presentedToken);
  return stored.length === presented.length && crypto.timingSafeEqual(stored, presented);
};

/**
 * Find the live session for a verified refresh JWT without putting the
 * request-supplied token into a database filter. App tokens have a verified
 * `sid`; legacy tokens without one fall back to checking the user's active
 * sessions in application code.
 * @param {{sub: string, sid?: string}} payload
 * @param {string} refreshToken
 * @returns {Promise<Token|null>}
 */
const findRefreshSession = async (payload, refreshToken) => {
  const filter = {
    user: payload.sub,
    type: tokenTypes.REFRESH,
    blacklisted: false,
    expires: { $gt: new Date() },
  };
  if (payload.sid) {
    const session = await Token.findOne({ ...filter, _id: payload.sid });
    return session && tokensMatch(session.token, refreshToken) ? session : null;
  }
  const sessions = await Token.find(filter).sort({ lastUsedAt: -1, createdAt: -1 }).limit(100);
  return sessions.find((session) => tokensMatch(session.token, refreshToken)) || null;
};

/**
 * Atomically claim an existing session row by replacing its current refresh
 * token. The filter carries the presented token plus user/type/expiry
 * predicates and the update never upserts, so a revoked or deleted session
 * cannot be recreated by a racing refresh.
 * @param {User} user
 * @param {Token} session - server-loaded session snapshot
 * @param {Object} [context]
 * @returns {Promise<Object|null>} null when the atomic claim lost
 */
const rotateAuthTokens = async (user, session, context = {}) => {
  const sessionPolicy = await securityPolicyService.getSessionPolicy();
  const now = new Date();
  const currentToken = session.token;
  const { tokens, refreshExpires } = buildAuthTokens(user, session._id, sessionPolicy);
  const claimed = await Token.findOneAndUpdate(
    {
      _id: session._id,
      token: currentToken,
      user: user.id,
      type: tokenTypes.REFRESH,
      blacklisted: false,
      expires: { $gt: now },
    },
    {
      $set: {
        token: tokens.refresh.token,
        expires: refreshExpires.toDate(),
        userAgent: context.userAgent || null,
        ipAddress: context.ipAddress || null,
        lastUsedAt: now,
      },
      $push: {
        rotatedTokens: {
          $each: [{ tokenHash: hashToken(currentToken), rotatedAt: now }],
          $slice: -ROTATION_HISTORY_LIMIT,
        },
      },
    },
    { returnDocument: 'after' }
  );
  if (!claimed) return null;
  await enforceMaxActiveSessions(user.id, session._id, sessionPolicy);
  return tokens;
};

/**
 * Find a session whose bounded rotation history contains the presented token.
 * @param {string} refreshToken
 * @param {{sub: string}} payload
 * @returns {Promise<{sessionId: ObjectId, rotatedAt: Date}|null>}
 */
const findRotatedRefreshSession = async (refreshToken, payload) => {
  const tokenHash = hashToken(refreshToken);
  const session = await Token.findOne({
    user: payload.sub,
    type: tokenTypes.REFRESH,
    'rotatedTokens.tokenHash': tokenHash,
  })
    .select('_id rotatedTokens')
    .lean();
  if (!session) return null;
  const rotation = (session.rotatedTokens || []).find((entry) => entry.tokenHash === tokenHash);
  if (!rotation) return null;
  return { sessionId: session._id, rotatedAt: rotation.rotatedAt };
};

const isWithinRefreshRotationGrace = (rotatedAt, now = new Date()) => {
  if (!rotatedAt) return false;
  const graceMs = Number(config.jwt.refreshRotationGraceSeconds) * 1000;
  const ageMs = now.getTime() - new Date(rotatedAt).getTime();
  return ageMs >= 0 && ageMs <= graceMs;
};

/**
 * Generate a single-use token for a pending email address. The signed token is
 * bound to the verified user, the proposed address, and (when available) the
 * session that requested the change. Token material is stored like other
 * single-use auth tokens; confirmation consumes it atomically later.
 * @param {User} user
 * @param {string} pendingEmail
 * @param {string|ObjectId|null} [sessionId]
 * @returns {Promise<{token: string, expires: Date, tokenId: ObjectId}>}
 */
const generateEmailChangeToken = async (user, pendingEmail, sessionId = null) => {
  const expires = moment().add(config.jwt.verifyEmailExpirationMinutes, 'minutes');
  const extraClaims = { email: pendingEmail };
  if (sessionId) extraClaims.sid = String(sessionId);
  const token = generateToken(user.id, expires, tokenTypes.EMAIL_CHANGE, undefined, user.passwordChangedAt, extraClaims);
  const tokenDoc = await saveToken(token, user.id, expires, tokenTypes.EMAIL_CHANGE);
  return { token, expires: expires.toDate(), tokenId: tokenDoc._id };
};

/**
 * Verify an email-change JWT and locate its active token document without
 * putting the request-supplied token into a database filter.
 * @param {string} token
 * @returns {Promise<{payload: Object, tokenDoc: Token}>}
 */
const verifyEmailChangeToken = async (token) => {
  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret, getVerifyOptions());
  } catch (error) {
    throw new Error('Email change token is invalid or expired');
  }
  if (payload.type !== tokenTypes.EMAIL_CHANGE || !payload.sub || !payload.email) {
    throw new Error('Email change token is invalid');
  }
  const candidates = await Token.find({
    user: payload.sub,
    type: tokenTypes.EMAIL_CHANGE,
    blacklisted: false,
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(100);
  const tokenDoc = candidates.find((candidate) => tokensMatch(candidate.token, token));
  if (!tokenDoc) throw new Error('Email change token is invalid or expired');
  return { payload, tokenDoc };
};

/**
 * Generate reset password token
 * @param {string} email
 * @returns {Promise<string|null>} null when the account does not exist, to avoid account enumeration
 */
const generateResetPasswordToken = async (email) => {
  const user = await userService.getUserByEmail(email);
  if (!user || !user.isEmailVerified) {
    return null;
  }
  const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
  const resetPasswordToken = generateToken(user.id, expires, tokenTypes.RESET_PASSWORD);
  await saveToken(resetPasswordToken, user.id, expires, tokenTypes.RESET_PASSWORD);
  return resetPasswordToken;
};

/**
 * Generate a single-use account restore token for a soft-deleted user.
 * @param {string} email
 * @returns {Promise<string|null>}
 */
const generateAccountRestoreToken = async (email) => {
  const user = await User.findOne({ email, deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  if (!user || user.purgedAt) return null;

  const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
  const token = generateToken(user.id, expires, tokenTypes.RESTORE_ACCOUNT);
  await saveToken(token, user.id, expires, tokenTypes.RESTORE_ACCOUNT);
  return token;
};

/**
 * Verify an account restore token and return the soft-deleted user.
 * @param {string} token
 * @returns {Promise<User>}
 */
const verifyAccountRestoreToken = async (token) => {
  try {
    const tokenDoc = await verifyToken(token, tokenTypes.RESTORE_ACCOUNT);
    const user = await User.findOne({ _id: tokenDoc.user, deletedAt: { $ne: null } }).setOptions({
      includeDeleted: true,
    });
    if (!user || user.purgedAt) throw new Error('Account cannot be restored');
    return user;
  } catch (error) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Account restore token is invalid or expired');
  }
};

/**
 * Generate verify email token
 * @param {User} user
 * @returns {Promise<string>}
 */
const generateVerifyEmailToken = async (user) => {
  const expires = moment().add(config.jwt.verifyEmailExpirationMinutes, 'minutes');
  const verifyEmailToken = generateToken(user.id, expires, tokenTypes.VERIFY_EMAIL);
  await saveToken(verifyEmailToken, user.id, expires, tokenTypes.VERIFY_EMAIL);
  return verifyEmailToken;
};

module.exports = {
  generateToken,
  saveToken,
  verifyToken,
  findUsableToken,
  isTokenPasswordCurrent,
  verifyRefreshToken,
  findRefreshSession,
  generateAuthTokens,
  rotateAuthTokens,
  findRotatedRefreshSession,
  isWithinRefreshRotationGrace,
  generateResetPasswordToken,
  generateAccountRestoreToken,
  verifyAccountRestoreToken,
  generateVerifyEmailToken,
  generateEmailChangeToken,
  verifyEmailChangeToken,
};
