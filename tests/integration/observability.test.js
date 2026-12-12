const request = require('supertest');
const app = require('../../src/app');

describe('observability routes', () => {
  test('hides /metrics when metrics are disabled', async () => {
    await request(app).get('/metrics').expect(404);
  });
});
