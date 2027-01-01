const config = require('../config/config');
const { MongoRateLimitStore, incrementRateLimitCounter } = require('./mongoRateLimitStore');
const { RedisRateLimitStore } = require('./redisRateLimitStore');

const getRateLimitStore = (namespace, windowMs) =>
  config.redis && config.redis.url
    ? new RedisRateLimitStore(namespace, windowMs)
    : new MongoRateLimitStore(namespace, windowMs);

const incrementCounter = async (namespace, key, windowMs) => {
  if (config.redis && config.redis.url) {
    const store = new RedisRateLimitStore(namespace, windowMs);
    return store.increment(key);
  }
  const store = new MongoRateLimitStore(namespace, windowMs);
  return store.increment(key);
};

module.exports = { getRateLimitStore, incrementCounter, incrementRateLimitCounter };
