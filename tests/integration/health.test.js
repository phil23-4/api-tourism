const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');

setupTestDB();

describe('Operational probes', () => {
  test('GET /health returns liveness without authentication', async () => {
    const res = await request(app).get('/health').expect(httpStatus.OK);

    expect(res.body).toMatchObject({ status: 'ok' });
    expect(res.body.uptime).toEqual(expect.any(Number));
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  test('GET /ready returns readiness when MongoDB is connected', async () => {
    const res = await request(app).get('/ready').expect(httpStatus.OK);

    expect(res.body).toMatchObject({ status: 'ok', database: 'connected' });
  });

  test('echoes a safe X-Request-Id header and uses it in the response body', async () => {
    const res = await request(app).get('/health').set('X-Request-Id', 'smoke-test-123').expect(httpStatus.OK);

    expect(res.headers['x-request-id']).toBe('smoke-test-123');
    expect(res.body.requestId).toBe('smoke-test-123');
  });

  test('replaces an unsafe X-Request-Id header', async () => {
    const res = await request(app).get('/health').set('X-Request-Id', 'bad id!').expect(httpStatus.OK);

    expect(res.headers['x-request-id']).not.toBe('bad id!');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/i);
  });
});
