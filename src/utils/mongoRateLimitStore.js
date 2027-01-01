const crypto = require('crypto');
const config = require('../config/config');
const { RateLimitCounter } = require('../models');

const EPOCH = new Date(0);

/**
 * Atomically increment a fixed-window counter in MongoDB. Expired windows reset
 * to one hit; concurrent increments share the same document and are safe
 * across processes (the store is the shared source of truth, not memory).
 * @param {string} key
 * @param {number} windowMs
 * @returns {Promise<{totalHits: number, resetTime: Date}>}
 */
const incrementRateLimitCounter = async (key, windowMs) => {
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowMs);
  const counter = await RateLimitCounter.findOneAndUpdate(
    { key },
    [
      {
        $set: {
          hits: {
            $cond: [{ $lte: [{ $ifNull: ['$resetAt', EPOCH] }, now] }, 1, { $add: [{ $ifNull: ['$hits', 0] }, 1] }],
          },
          resetAt: {
            $cond: [{ $lte: [{ $ifNull: ['$resetAt', EPOCH] }, now] }, resetAt, '$resetAt'],
          },
        },
      },
    ],
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, updatePipeline: true }
  );
  return { totalHits: counter.hits, resetTime: counter.resetAt };
};

/**
 * express-rate-limit store backed by the shared MongoDB counter collection.
 * Each limiter gets its own namespace, so multiple limiters never share a
 * counter for the same key.
 */
class MongoRateLimitStore {
  constructor(namespace, windowMs) {
    this.namespace = namespace;
    this.windowMs = windowMs;
    this.prefix = `${namespace}:`;
  }

  init(options = {}) {
    if (options.windowMs) this.windowMs = options.windowMs;
  }

  scopedKey(key) {
    const digest = crypto.createHmac('sha256', config.jwt.secret).update(`${this.namespace}:${key}`).digest('hex');
    return `rate-limit:${digest}`;
  }

  async increment(key) {
    return incrementRateLimitCounter(this.scopedKey(key), this.windowMs);
  }

  async decrement(key) {
    await RateLimitCounter.updateOne({ key: this.scopedKey(key), hits: { $gt: 0 } }, { $inc: { hits: -1 } }).exec();
  }

  async resetKey(key) {
    await RateLimitCounter.deleteOne({ key: this.scopedKey(key) }).exec();
  }
}

module.exports = { MongoRateLimitStore, incrementRateLimitCounter };
