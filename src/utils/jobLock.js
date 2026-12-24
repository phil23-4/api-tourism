const crypto = require('crypto');
const { JobLock } = require('../models');
const logger = require('../config/logger');
const { JobLeaseLostError } = require('./jobLeaseContext');

const ownerId = () => crypto.randomUUID();

const decorate = (doc) => {
  const lease = {
    key: doc.key,
    owner: doc.owner,
    fencingToken: doc.fencingToken || 0,
    expiresAt: new Date(doc.expiresAt),
    heartbeatAt: doc.heartbeatAt || null,
    lost: false,
    released: false,
    lostAt: null,
    lostReason: null,
    isHeld() {
      return !this.lost && !this.released && new Date(this.expiresAt).getTime() > Date.now();
    },
    release() {
      this.released = true;
    },
    assertHeld() {
      if (!this.isHeld()) throw new JobLeaseLostError(this.key, this.lostReason || 'expired');
    },
    markLost(reason) {
      if (this.lost) return;
      this.lost = true;
      this.lostAt = new Date();
      this.lostReason = reason || 'expired';
      logger.warn(`Job lease lost for ${this.key}: ${this.lostReason}`);
    },
  };
  return lease;
};

/**
 * Acquire a renewable lease. An expired holder can be reclaimed; a live lease
 * is never stolen. The fencing token increases on every acquisition and all
 * renew/release operations are conditioned on the token and owner.
 * @param {string} key
 * @param {number} ttlMs
 * @returns {Promise<object|null>}
 */
const acquireLock = async (key, ttlMs) => {
  const owner = ownerId();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  try {
    const lock = await JobLock.findOneAndUpdate(
      { key, $or: [{ expiresAt: { $lte: now } }, { expiresAt: { $exists: false } }] },
      { $set: { key, owner, expiresAt, heartbeatAt: now }, $inc: { fencingToken: 1 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    return lock ? decorate(lock) : null;
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
};

const renewLock = async (lock, ttlMs, now = new Date()) => {
  if (!lock || !lock.isHeld()) return false;
  const updated = await JobLock.findOneAndUpdate(
    { key: lock.key, owner: lock.owner, fencingToken: lock.fencingToken, expiresAt: { $gt: now } },
    { $set: { expiresAt: new Date(now.getTime() + ttlMs), heartbeatAt: now } },
    { returnDocument: 'after' }
  );
  if (!updated) return false;
  Object.assign(lock, {
    expiresAt: new Date(updated.expiresAt),
    heartbeatAt: updated.heartbeatAt ? new Date(updated.heartbeatAt) : now,
  });
  return true;
};

const releaseLock = async (lock) => {
  if (!lock) return;
  const filter = { key: lock.key, owner: lock.owner };
  if (lock.fencingToken) filter.fencingToken = lock.fencingToken;
  await JobLock.deleteOne(filter);
};

const withLock = async (key, ttlMs, fn) => {
  const lock = await acquireLock(key, ttlMs);
  if (!lock) return { acquired: false };

  let renewing = false;
  const intervalMs = Math.max(50, Math.min(Math.floor(ttlMs / 3), 30 * 1000));
  const timer = setInterval(() => {
    if (renewing || lock.lost) return;
    renewing = true;
    renewLock(lock, ttlMs)
      .then((renewed) => {
        if (!renewed) lock.markLost('renewal rejected');
      })
      .catch((error) => lock.markLost(`renewal failed: ${error.message}`))
      .finally(() => {
        renewing = false;
      });
  }, intervalMs);
  if (timer.unref) timer.unref();

  try {
    const result = await fn(lock);
    if (!lock.isHeld()) throw new JobLeaseLostError(key, lock.lostReason || 'expired');
    return { acquired: true, result };
  } finally {
    lock.release();
    clearInterval(timer);
    await releaseLock(lock).catch((error) => logger.warn(`Unable to release job lease ${key}: ${error.message}`));
  }
};

module.exports = { acquireLock, renewLock, releaseLock, withLock };
