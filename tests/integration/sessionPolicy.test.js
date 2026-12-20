const request = require('supertest');
const httpStatus = require('http-status');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Token } = require('../../src/models');
const securityPolicyService = require('../../src/services/securityPolicy.service');
const { tokenTypes } = require('../../src/config/tokens');
const { insertUsers, admin } = require('../fixtures/user.fixture');

setupTestDB();

const login = () => request(app).post('/v1/auth/login').send({ email: admin.email, password: admin.password });

describe('Session policy', () => {
  test('issues tokens with the configured access and refresh lifetimes', async () => {
    await insertUsers([admin]);
    await securityPolicyService.updatePolicy({
      session: { accessTokenMinutes: 45, refreshTokenDays: 14 },
    });

    const res = await login().expect(httpStatus.OK);
    const access = jwt.decode(res.body.tokens.access.token);
    const refresh = jwt.decode(res.body.tokens.refresh.token);
    expect(access.exp - access.iat).toBeGreaterThanOrEqual(45 * 60 - 1);
    expect(access.exp - access.iat).toBeLessThanOrEqual(45 * 60);
    expect(refresh.exp - refresh.iat).toBeGreaterThanOrEqual(14 * 24 * 60 * 60 - 1);
    expect(refresh.exp - refresh.iat).toBeLessThanOrEqual(14 * 24 * 60 * 60);
  });

  test('keeps only the configured number of active sessions', async () => {
    await insertUsers([admin]);
    await securityPolicyService.updatePolicy({ session: { maxActiveSessions: 2 } });

    const first = await login().expect(httpStatus.OK);
    await login().expect(httpStatus.OK);
    const third = await login().expect(httpStatus.OK);

    expect(await Token.countDocuments({ user: admin._id, type: tokenTypes.REFRESH })).toBe(2);
    await request(app)
      .get('/v1/auth/sessions')
      .set('Authorization', `Bearer ${first.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .get('/v1/auth/sessions')
      .set('Authorization', `Bearer ${third.body.tokens.access.token}`)
      .expect(httpStatus.OK);
  });

  test('rejects and revokes an access session after the idle timeout', async () => {
    await insertUsers([admin]);
    await securityPolicyService.updatePolicy({ session: { idleTimeoutMinutes: 1 } });
    const res = await login().expect(httpStatus.OK);
    const payload = jwt.decode(res.body.tokens.access.token);
    await Token.updateOne({ _id: payload.sid }, { $set: { lastUsedAt: new Date(Date.now() - 2 * 60 * 1000) } });

    const expired = await request(app)
      .get('/v1/auth/sessions')
      .set('Authorization', `Bearer ${res.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    expect(expired.body.errorCode).toBe('SESSION_IDLE_TIMEOUT');
    expect(await Token.exists({ _id: payload.sid })).toBeNull();
  });

  test('rejects and removes an idle refresh session', async () => {
    await insertUsers([admin]);
    await securityPolicyService.updatePolicy({ session: { idleTimeoutMinutes: 1 } });
    const res = await login().expect(httpStatus.OK);
    const payload = jwt.decode(res.body.tokens.refresh.token);
    await Token.updateOne({ _id: payload.sid }, { $set: { lastUsedAt: new Date(Date.now() - 2 * 60 * 1000) } });

    const expired = await request(app)
      .post('/v1/auth/refresh-tokens')
      .send({ refreshToken: res.body.tokens.refresh.token })
      .expect(httpStatus.UNAUTHORIZED);
    expect(expired.body.errorCode).toBe('SESSION_IDLE_TIMEOUT');
    expect(await Token.exists({ _id: payload.sid })).toBeNull();
  });
});
