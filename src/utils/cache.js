const crypto = require('crypto');
const config = require('../config/config');
const { getRedisClient } = require('./redisClient');

const PREFIX = 'zta:cache:';
const digestKey = (key) => crypto.createHmac('sha256', config.jwt.secret).update(String(key)).digest('hex');

const getJson = async (key) => {
  const client = await getRedisClient();
  if (!client) return null;
  try {
    const value = await client.get(`${PREFIX}${digestKey(key)}`);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    return null;
  }
};

const setJson = async (key, value, ttlSeconds = config.redis.cacheTtlSeconds) => {
  const client = await getRedisClient();
  if (!client) return false;
  try {
    await client.set(`${PREFIX}${digestKey(key)}`, JSON.stringify(value), { EX: ttlSeconds });
    return true;
  } catch (error) {
    return false;
  }
};

const del = async (...keys) => {
  const client = await getRedisClient();
  if (!client || !keys.length) return false;
  try {
    await client.del(...keys.map((key) => `${PREFIX}${digestKey(key)}`));
    return true;
  } catch (error) {
    return false;
  }
};

module.exports = { getJson, setJson, del, digestKey };
