const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { ApiClient, ApiClientUsage, AuditEvent } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const adminAuth = { Authorization: `Bearer ${adminAccessToken}` };
const userAuth = { Authorization: `Bearer ${userOneAccessToken}` };

const createClient = (overrides = {}) =>
  request(app)
    .post('/v1/admin/api-clients')
    .set(adminAuth)
    .send({
      name: 'Partner Catalogue',
      description: 'Partner integration',
      scopes: ['catalog:read', 'guides:read', 'usage:read'],
      quotaPerMinute: 100,
      quotaPerDay: 1000,
      ...overrides,
    });

describe('API client management and OAuth client credentials', () => {
  test('requires admin permissions, validates scopes, and returns the secret only once', async () => {
    await insertUsers([admin, userOne]);

    const forbidden = await request(app)
      .post('/v1/admin/api-clients')
      .set(userAuth)
      .send({ name: 'Nope', scopes: ['catalog:read'] })
      .expect(httpStatus.FORBIDDEN);
    expect(forbidden.status).toBe(403);

    const invalidScopes = await createClient({ scopes: ['not:a:scope'] }).expect(httpStatus.BAD_REQUEST);
    expect(invalidScopes.body.errorCode).toBe('VALIDATION_ERROR');

    const created = await createClient().expect(httpStatus.CREATED);
    expect(created.body.clientSecret).toMatch(/^zta_sk_/);
    expect(created.body.apiClient).toMatchObject({
      name: 'Partner Catalogue',
      scopes: ['catalog:read', 'guides:read', 'usage:read'],
      quotaPerMinute: 100,
      quotaPerDay: 1000,
      active: true,
    });
    expect(created.body.apiClient.clientId).toMatch(/^zta_/);
    expect(created.body.apiClient).not.toHaveProperty('secretHash');

    const stored = await ApiClient.findOne({ clientId: created.body.apiClient.clientId }).lean();
    expect(stored.secretHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(created.body)).not.toContain(stored.secretHash);

    const list = await request(app).get('/v1/admin/api-clients').set(adminAuth).expect(httpStatus.OK);
    expect(list.body.apiClients.totalResults).toBe(1);
    expect(list.body.apiClients.results[0]).not.toHaveProperty('secretHash');

    const events = await AuditEvent.find({ resourceType: 'api_client', resourceId: stored._id }).lean();
    expect(events.map((event) => event.action)).toContain('api_client.created');
  });

  test('issues OAuth client-credentials tokens and enforces scopes and API key auth', async () => {
    await insertUsers([admin]);
    const created = await createClient().expect(httpStatus.CREATED);
    const { clientId } = created.body.apiClient;
    const { clientSecret } = created.body;

    const token = await request(app)
      .post('/v1/oauth/token')
      .send({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
      .expect(httpStatus.OK);
    expect(token.body).toMatchObject({
      token_type: 'Bearer',
      scope: 'catalog:read guides:read usage:read',
      expires_in: 3600,
    });
    expect(token.body.access_token).toEqual(expect.any(String));

    const basic = await request(app)
      .post('/v1/oauth/token')
      .set('Authorization', `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`)
      .send({ grant_type: 'client_credentials', scope: 'catalog:read' })
      .expect(httpStatus.OK);
    expect(basic.body.scope).toBe('catalog:read');

    const wrongSecret = await request(app)
      .post('/v1/oauth/token')
      .send({ grant_type: 'client_credentials', client_id: clientId, client_secret: 'wrong-secret' })
      .expect(httpStatus.UNAUTHORIZED);
    expect(wrongSecret.body.errorCode).toBe('INVALID_CLIENT');

    const disallowedScope = await request(app)
      .post('/v1/oauth/token')
      .send({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
        scope: 'admin:all',
      })
      .expect(httpStatus.BAD_REQUEST);
    expect(disallowedScope.body.errorCode).toBe('INVALID_SCOPES');

    const headers = { Authorization: `Bearer ${token.body.access_token}` };
    const me = await request(app).get('/v1/partner/me').set(headers).expect(httpStatus.OK);
    expect(me.body.client).toMatchObject({ clientId, scopes: ['catalog:read', 'guides:read', 'usage:read'] });

    const tours = await request(app).get('/v1/partner/tours').set(headers).expect(httpStatus.OK);
    expect(tours.body.status).toBe('success');
    expect(tours.body.tour).toMatchObject({ results: [] });

    const guides = await request(app).get('/v1/partner/guides').set(headers).expect(httpStatus.OK);
    expect(guides.body.status).toBe('success');

    const apiKey = await request(app)
      .get('/v1/partner/me')
      .set('X-API-Key', `${clientId}.${clientSecret}`)
      .expect(httpStatus.OK);
    expect(apiKey.body.client.clientId).toBe(clientId);

    const noAuth = await request(app).get('/v1/partner/me').expect(httpStatus.UNAUTHORIZED);
    expect(noAuth.body.errorCode).toBe('UNAUTHORIZED');

    const badKey = await request(app)
      .get('/v1/partner/me')
      .set('X-API-Key', `${clientId}.wrong`)
      .expect(httpStatus.UNAUTHORIZED);
    expect(badKey.body.errorCode).toBe('INVALID_CLIENT');

    const catalogOnly = await createClient({ name: 'Catalog Only', scopes: ['catalog:read'] }).expect(httpStatus.CREATED);
    const catalogToken = await request(app)
      .post('/v1/oauth/token')
      .send({
        grant_type: 'client_credentials',
        client_id: catalogOnly.body.apiClient.clientId,
        client_secret: catalogOnly.body.clientSecret,
        scope: 'catalog:read',
      })
      .expect(httpStatus.OK);
    const insufficient = await request(app)
      .get('/v1/partner/me/usage')
      .set('Authorization', `Bearer ${catalogToken.body.access_token}`)
      .expect(httpStatus.FORBIDDEN);
    expect(insufficient.body.errorCode).toBe('INSUFFICIENT_SCOPE');
  });

  test('enforces per-minute quotas, records usage, rotates secrets, and deactivates clients', async () => {
    await insertUsers([admin]);
    const created = await createClient({ name: 'Quota Client', quotaPerMinute: 2, quotaPerDay: 1000 }).expect(
      httpStatus.CREATED
    );
    const { clientId } = created.body.apiClient;
    const { clientSecret } = created.body;
    const apiKey = `${clientId}.${clientSecret}`;

    await request(app).get('/v1/partner/me').set('X-API-Key', apiKey).expect(httpStatus.OK);
    await request(app).get('/v1/partner/me').set('X-API-Key', apiKey).expect(httpStatus.OK);
    const limited = await request(app).get('/v1/partner/me').set('X-API-Key', apiKey).expect(httpStatus.TOO_MANY_REQUESTS);
    expect(limited.body.errorCode).toBe('RATE_LIMITED');
    expect(limited.headers['retry-after']).toBeDefined();

    const usage = await request(app)
      .get(`/v1/admin/api-clients/${clientId}/usage`)
      .query({ days: 7 })
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(usage.body.usage.daily).toHaveLength(7);
    expect(usage.body.usage.summary.requests).toBe(3);
    await new Promise((resolve) => setTimeout(resolve, 25));
    const refreshed = await request(app)
      .get(`/v1/admin/api-clients/${clientId}/usage`)
      .query({ days: 7 })
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(refreshed.body.usage.summary.clientErrors).toBeGreaterThanOrEqual(1);

    const storedUsage = await ApiClientUsage.countDocuments();
    expect(storedUsage).toBeGreaterThan(0);

    const token = await request(app)
      .post('/v1/oauth/token')
      .send({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
      .expect(httpStatus.OK);
    const oldToken = token.body.access_token;

    const rotated = await request(app)
      .post(`/v1/admin/api-clients/${clientId}/rotate-secret`)
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(rotated.body.clientSecret).not.toBe(clientSecret);
    await request(app).get('/v1/partner/me').set('Authorization', `Bearer ${oldToken}`).expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .post('/v1/oauth/token')
      .send({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
      .expect(httpStatus.UNAUTHORIZED);
    const newToken = await request(app)
      .post('/v1/oauth/token')
      .send({ grant_type: 'client_credentials', client_id: clientId, client_secret: rotated.body.clientSecret })
      .expect(httpStatus.OK);

    const deactivated = await request(app)
      .post(`/v1/admin/api-clients/${clientId}/deactivate`)
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(deactivated.body.apiClient.active).toBe(false);
    await request(app)
      .get('/v1/partner/me')
      .set('Authorization', `Bearer ${newToken.body.access_token}`)
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .post('/v1/oauth/token')
      .send({ grant_type: 'client_credentials', client_id: clientId, client_secret: rotated.body.clientSecret })
      .expect(httpStatus.UNAUTHORIZED);

    const events = await AuditEvent.find({ resourceType: 'api_client' }).lean();
    const actions = events.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(['api_client.created', 'api_client.secret_rotated', 'api_client.deactivated'])
    );
  });
});
