const crypto = require('crypto');
const { JobLock } = require('../models');

const ownerId = () => crypto.randomUUID();

/**
 * Acquire a best-effort cross-process lock. Returns null when another worker holds it.
 * @param {string} key
 * @param {number} ttlMs
 * @returns {Promise<{key: string, owner: string}|null>}
 */
const acquireLock = async (key, ttlMs) => {
  const owner = ownerId();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  try {
    const lock = await JobLock.findOneAndUpdate(
      { key, $or: [{ expiresAt: { $lte: now } }, { expiresAt: { $exists: false } }] },
      { $set: { key, owner, expiresAt } },
      { upsert: true, returnDocument: 'after' }
    );
    return lock ? { key, owner } : null;
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
};

const releaseLock = async (lock) => {
  if (!lock) return;
  await JobLock.deleteOne({ key: lock.key, owner: lock.owner });
};

const withLock = async (key, ttlMs, fn) => {
  const lock = await acquireLock(key, ttlMs);
  if (!lock) return { acquired: false };
  try {
    const result = await fn();
    return { acquired: true, result };
  } finally {
    await releaseLock(lock);
  }
};

module.exports = { acquireLock, releaseLock, withLock };
