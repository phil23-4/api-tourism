const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const { Token } = require('../models');
const { tokenTypes } = require('../config/tokens');
const config = require('../config/config');
const cache = require('../utils/cache');

const ACTIVE_SESSION_FILTER = (userId) => ({
  user: userId,
  type: tokenTypes.REFRESH,
  blacklisted: false,
  expires: { $gt: new Date() },
});

const toSession = (doc, currentSessionId) => ({
  id: doc._id,
  userAgent: doc.userAgent || null,
  ipAddress: doc.ipAddress || null,
  createdAt: doc.createdAt,
  lastUsedAt: doc.lastUsedAt || doc.createdAt,
  expiresAt: doc.expires,
  current: Boolean(currentSessionId && doc._id.toString() === currentSessionId.toString()),
});

/**
 * List a user's active refresh-token sessions without exposing token material.
 * @param {ObjectId} userId
 * @param {string|ObjectId} [currentSessionId]
 * @returns {Promise<Array>}
 */
const invalidateSessionCache = async (userId) => {
  if (userId) await cache.del(`sessions:${String(userId)}`);
};

const listSessions = async (userId, currentSessionId = null) => {
  const cacheKey = `sessions:${String(userId)}`;
  let sessions = await cache.getJson(cacheKey);
  if (!Array.isArray(sessions)) {
    const docs = await Token.find(ACTIVE_SESSION_FILTER(userId)).sort({ createdAt: -1, _id: -1 });
    sessions = docs.map((session) => toSession(session, null));
    await cache.setJson(cacheKey, sessions, config.redis.sessionCacheSeconds);
  }
  return sessions.map((session) => ({
    ...session,
    current: Boolean(currentSessionId && String(session.id) === String(currentSessionId)),
  }));
};

/**
 * Revoke (delete) one session owned by the user.
 * @param {ObjectId} userId
 * @param {ObjectId} sessionId
 * @returns {Promise<Token>}
 */
const revokeSession = async (userId, sessionId) => {
  const session = await Token.findOneAndDelete({
    _id: sessionId,
    user: userId,
    type: tokenTypes.REFRESH,
  });
  if (!session) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Session not found', true, '', 'SESSION_NOT_FOUND');
  }
  await invalidateSessionCache(userId);
  return session;
};

/**
 * Revoke all refresh-token sessions for a user, optionally keeping one.
 * @param {ObjectId} userId
 * @param {Object} [options]
 * @param {string|ObjectId|null} [options.exceptSessionId]
 * @returns {Promise<number>} number of revoked sessions
 */
const revokeAllSessions = async (userId, { exceptSessionId = null } = {}) => {
  const filter = { user: userId, type: tokenTypes.REFRESH };
  if (exceptSessionId) filter._id = { $ne: exceptSessionId };
  const result = await Token.deleteMany(filter);
  await invalidateSessionCache(userId);
  return result.deletedCount || 0;
};

const isIdleExpired = (session, idleTimeoutMinutes, now = new Date()) => {
  if (!session || !idleTimeoutMinutes) return false;
  const lastActivity = new Date(session.lastUsedAt || session.createdAt || 0).getTime();
  if (!lastActivity) return false;
  return now.getTime() - lastActivity > idleTimeoutMinutes * 60 * 1000;
};

module.exports = { listSessions, revokeSession, revokeAllSessions, isIdleExpired, invalidateSessionCache };
