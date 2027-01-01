jest.mock('express-mongo-sanitize', () => {
  const middleware = jest.fn((req, res, next) => next());
  return jest.fn(() => middleware);
});

const request = require('supertest');
const expressMongoSanitize = require('express-mongo-sanitize');
const app = require('../../../src/app');

describe('Mongo operator sanitization', () => {
  const sanitizeMiddleware = expressMongoSanitize.mock.results[0].value;

  test('skips raw webhook bodies but sanitizes ordinary API requests', async () => {
    sanitizeMiddleware.mockClear();
    await request(app).post('/v1/webhooks/unknown').set('Content-Type', 'application/json').send({ $gt: '' }).expect(404);
    expect(sanitizeMiddleware).not.toHaveBeenCalled();

    await request(app).get('/health').expect(200);
    expect(sanitizeMiddleware).toHaveBeenCalledTimes(1);
  });
});
