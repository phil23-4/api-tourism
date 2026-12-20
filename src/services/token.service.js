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

/**
 * Generate auth tokens
 * @param {User} user
 * @param {Object} [context] - Session context (sessionId, userAgent, ipAddress)
 * @returns {Promise<Object>}
 */
const generateAuthTokens = async (user, context = {}) => {
  const sessionPolicy = await securityPolicyService.getSessionPolicy();
  const accessTokenExpires = moment().add(sessionPolicy.accessTokenMinutes, 'minutes');
  const refreshTokenExpires = moment().add(sessionPolicy.refreshTokenDays, 'days');
  const sessionId = context.sessionId || new mongoose.Types.ObjectId();
  const sid = sessionId.toString();
  const accessToken = generateToken(user.id, accessTokenExpires, tokenTypes.ACCESS, undefined, user.passwordChangedAt, {
    sid,
  });
  const refreshToken = generateToken(user.id, refreshTokenExpires, tokenTypes.REFRESH, undefined, user.passwordChangedAt, {
    sid,
  });

  // Refresh rotation reuses the same session document so the session list and
  // access-token linkage stay stable across token refreshes.
  await Token.findOneAndUpdate(
    { _id: sessionId },
    {
      $set: {
        token: refreshToken,
        user: user.id,
        expires: refreshTokenExpires.toDate(),
        type: tokenTypes.REFRESH,
        blacklisted: false,
        userAgent: context.userAgent || null,
        ipAddress: context.ipAddress || null,
        lastUsedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  if (sessionPolicy.maxActiveSessions > 0) {
    const activeSessions = await Token.find({
      user: user.id,
      type: tokenTypes.REFRESH,
      expires: { $gt: new Date() },
    })
      .sort({ lastUsedAt: -1, createdAt: -1 })
      .select('_id')
      .lean();
    const keepOthers = Math.max(0, sessionPolicy.maxActiveSessions - 1);
    const stale = activeSessions
      .filter((active) => String(active._id) !== sid)
      .slice(keepOthers)
      .map((active) => active._id);
    if (stale.length) {
      await Token.deleteMany({ _id: { $in: stale }, user: user.id, type: tokenTypes.REFRESH });
    }
  }

  return {
    access: {
      token: accessToken,
      expires: accessTokenExpires.toDate(),
    },
    refresh: {
      token: refreshToken,
      expires: refreshTokenExpires.toDate(),
    },
  };
};

/**
 * Generate reset password token
 * @param {string} email
 * @returns {Promise<string|null>} null when the account does not exist, to avoid account enumeration
 */
const generateResetPasswordToken = async (email) => {
  const user = await userService.getUserByEmail(email);
  if (!user) {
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
  isTokenPasswordCurrent,
  generateAuthTokens,
  generateResetPasswordToken,
  generateAccountRestoreToken,
  verifyAccountRestoreToken,
  generateVerifyEmailToken,
};
