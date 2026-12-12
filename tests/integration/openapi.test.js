const request = require('supertest');
const app = require('../../src/app');

describe('OpenAPI artifact', () => {
  test('serves the generated OpenAPI document in production and development', async () => {
    const res = await request(app).get('/v1/openapi.json').expect(200);

    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.openapi).toBe('3.0.0');
    expect(res.body.info.title).toBe('Zim Tourism API');
    expect(res.body.paths['/auth/login']).toBeDefined();
    expect(res.body.components.schemas.Error.properties.errorCode).toBeDefined();
  });
});
