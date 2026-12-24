const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const config = require('../../src/config/config');
const logger = require('../../src/config/logger');
const { MongoRateLimitStore } = require('../../src/utils/mongoRateLimitStore');

describe('Auth routes', () => {
  describe('GET /v1/docs', () => {
    test('should return 404 when running in production', async () => {
      jest.spyOn(logger, 'error').mockImplementation(() => {});
      jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const originalEnv = config.env;
      const increment = jest
        .spyOn(MongoRateLimitStore.prototype, 'increment')
        .mockResolvedValue({ totalHits: 1, resetTime: new Date(Date.now() + 60 * 1000) });
      config.env = 'production';
      try {
        await request(app).get('/v1/docs').send().expect(httpStatus.NOT_FOUND);
      } finally {
        config.env = originalEnv;
        increment.mockRestore();
      }
    });
  });
});
