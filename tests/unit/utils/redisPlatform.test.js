const config = require('../../../src/config/config');
const { isRedisConfigured, getRedisClient } = require('../../../src/utils/redisClient');
const cache = require('../../../src/utils/cache');
const { getRateLimitStore } = require('../../../src/utils/rateLimitCounter');
const { MongoRateLimitStore } = require('../../../src/utils/mongoRateLimitStore');

describe('Redis platform adapters (fallback when REDIS_URL is unset)', () => {
  test('keeps the optional Redis integration disabled and falls back to MongoDB', async () => {
    expect(config.redis.url).toBe('');
    expect(isRedisConfigured()).toBe(false);
    await expect(getRedisClient()).resolves.toBeNull();
    await expect(cache.getJson('missing')).resolves.toBeNull();
    await expect(cache.setJson('key', { value: 1 })).resolves.toBe(false);
    await expect(cache.del('key')).resolves.toBe(false);
    expect(getRateLimitStore('unit-test', 60000)).toBeInstanceOf(MongoRateLimitStore);
    expect(cache.digestKey('same')).toBe(cache.digestKey('same'));
    expect(cache.digestKey('same')).not.toBe(cache.digestKey('other'));
  });
});
