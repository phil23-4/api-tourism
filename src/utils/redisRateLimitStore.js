/* eslint-disable global-require */
const crypto = require('crypto');
const config = require('../config/config');
const { getRedisClient } = require('./redisClient');
const { incrementRateLimitCounter } = require('./mongoRateLimitStore');

/**
 * express-rate-limit compatible store backed by Redis when REDIS_URL is
 * configured. Redis stores only hashed keys and a millisecond expiry; if Redis
 * is unavailable the store falls back to the shared MongoDB counter.
 */
class RedisRateLimitStore {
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
    const client = await getRedisClient();
    if (!client) return incrementRateLimitCounter(this.scopedKey(key), this.windowMs);
    try {
      const redisKey = `zta:${this.scopedKey(key)}`;
      const totalHits = await client.incr(redisKey);
      if (totalHits === 1) await client.pExpire(redisKey, this.windowMs);
      let ttl = await client.pTTL(redisKey);
      if (!Number.isFinite(ttl) || ttl < 0) {
        await client.pExpire(redisKey, this.windowMs);
        ttl = this.windowMs;
      }
      return { totalHits, resetTime: new Date(Date.now() + ttl) };
    } catch (error) {
      return incrementRateLimitCounter(this.scopedKey(key), this.windowMs);
    }
  }

  async decrement(key) {
    const client = await getRedisClient();
    if (!client) {
      const { RateLimitCounter } = require('../models');
      await RateLimitCounter.updateOne({ key: this.scopedKey(key), hits: { $gt: 0 } }, { $inc: { hits: -1 } }).exec();
      return;
    }
    try {
      await client.decr(`zta:${this.scopedKey(key)}`);
    } catch (error) {
      // Best-effort undo; the window still expires on its own.
    }
  }

  async resetKey(key) {
    const client = await getRedisClient();
    if (!client) {
      const { RateLimitCounter } = require('../models');
      await RateLimitCounter.deleteOne({ key: this.scopedKey(key) }).exec();
      return;
    }
    try {
      await client.del(`zta:${this.scopedKey(key)}`);
    } catch (error) {
      // Best-effort reset.
    }
  }
}

module.exports = { RedisRateLimitStore };
