/* eslint-disable global-require */
const config = require('../config/config');
const logger = require('../config/logger');

let clientPromise = null;

const isRedisConfigured = () => Boolean(config.redis && config.redis.url);

const resetRedisClient = () => {
  clientPromise = null;
};

const getRedisClient = async () => {
  if (!isRedisConfigured()) return null;
  if (!clientPromise) {
    clientPromise = (async () => {
      try {
        const { createClient } = require('redis');
        const client = createClient({ url: config.redis.url });
        client.on('error', (error) => {
          logger.warn(`Redis client error: ${error.message}`);
        });
        await client.connect();
        return client;
      } catch (error) {
        logger.warn(`Unable to connect to Redis; falling back to MongoDB: ${error.message}`);
        clientPromise = null;
        return null;
      }
    })();
  }
  return clientPromise;
};

module.exports = { isRedisConfigured, getRedisClient, resetRedisClient };
