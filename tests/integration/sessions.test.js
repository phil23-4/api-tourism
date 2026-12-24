const request = require('supertest');
const httpStatus = require('http-status');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Token } = require('../../src/models');
const { tokenTypes } = require('../../src/config/tokens');
const { deferred } = require('../utils/interleaving');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const login = (email, password, userAgent = 'jest-agent') =>
  request(app).post('/v1/auth/login').set('User-Agent', userAgent).send({ email, password });

const listSessions = (token) => request(app).get('/v1/auth/sessions').set('Authorization', `Bearer ${token}`);
const requestRefresh = (refreshToken) => request(app).post('/v1/auth/refresh-tokens').send({ refreshToken });
const ageRotationHistory = (sessionId) =>
  Token.updateOne({ _id: sessionId }, { $set: { 'rotatedTokens.$[].rotatedAt': new Date(Date.now() - 60 * 60 * 1000) } });

const pauseNextRefreshClaim = () => {
  const reached = deferred();
  const release = deferred();
  const original = Token.findOneAndUpdate;
  let intercepted = false;
  const spy = jest.spyOn(Token, 'findOneAndUpdate').mockImplementation(function pauseClaim(filter, update, options) {
    if (!intercepted && update && update.$push && update.$push.rotatedTokens) {
      intercepted = true;
      reached.resolve();
      return release.promise.then(() => original.call(this, filter, update, options));
    }
    return original.call(this, filter, update, options);
  });
  return { spy, reached, release };
};

const pauseConcurrentRefreshClaims = (participants) => {
  const gate = deferred();
  const original = Token.findOneAndUpdate;
  let waiting = 0;
  let released = false;
  const spy = jest.spyOn(Token, 'findOneAndUpdate').mockImplementation(function pauseClaim(filter, update, options) {
    const isClaim = Boolean(update && update.$push && update.$push.rotatedTokens);
    if (isClaim && !released) {
      waiting += 1;
      if (waiting === participants) {
        released = true;
        gate.resolve();
      }
      if (waiting <= participants) {
        return gate.promise.then(() => original.call(this, filter, update, options));
      }
    }
    return original.call(this, filter, update, options);
  });
  return { spy, waitingCount: () => waiting };
};

describe('Session routes', () => {
  beforeEach(async () => {
    await insertUsers([userOne, userTwo, admin]);
  });

  test('lists active sessions with metadata and marks the current one', async () => {
    const first = await login(userOne.email, userOne.password, 'phone-a').expect(httpStatus.OK);
    await login(userOne.email, userOne.password, 'laptop-b').expect(httpStatus.OK);

    const withFirst = await listSessions(first.body.tokens.access.token).expect(httpStatus.OK);
    expect(withFirst.body.sessions).toHaveLength(2);
    expect(withFirst.body.sessions.every((session) => session.token === undefined)).toBe(true);
    expect(withFirst.body.sessions.filter((session) => session.current)).toHaveLength(1);
    expect(withFirst.body.sessions.find((session) => session.current).userAgent).toBe('phone-a');
    expect(withFirst.body.sessions.map((session) => session.userAgent).sort()).toEqual(['laptop-b', 'phone-a']);
  });

  test('revokes one session and immediately invalidates its access token', async () => {
    const first = await login(userOne.email, userOne.password, 'phone-a').expect(httpStatus.OK);
    const second = await login(userOne.email, userOne.password, 'laptop-b').expect(httpStatus.OK);

    const sessions = await listSessions(second.body.tokens.access.token).expect(httpStatus.OK);
    const phoneSession = sessions.body.sessions.find((session) => session.userAgent === 'phone-a');

    await request(app)
      .delete(`/v1/auth/sessions/${phoneSession.id}`)
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.NO_CONTENT);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${first.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.OK);
    expect(await AuditEvent.countDocuments({ action: 'auth.session_revoked' })).toBe(1);
  });

  test('revokes all sessions except the current one and supports revoking everything', async () => {
    const first = await login(userOne.email, userOne.password, 'phone-a').expect(httpStatus.OK);
    const second = await login(userOne.email, userOne.password, 'laptop-b').expect(httpStatus.OK);

    const keepCurrent = await request(app)
      .delete('/v1/auth/sessions')
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.OK);
    expect(keepCurrent.body.revoked).toBe(1);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${first.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.OK);

    const all = await request(app)
      .delete('/v1/auth/sessions')
      .query({ keepCurrent: false })
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.OK);
    expect(all.body.revoked).toBe(1);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    expect(await AuditEvent.countDocuments({ action: 'auth.sessions_revoked' })).toBe(2);
  });

  test('does not allow revoking another user session through the self-service route', async () => {
    const victim = await login(userOne.email, userOne.password).expect(httpStatus.OK);
    const attacker = await login(userTwo.email, userTwo.password).expect(httpStatus.OK);
    const victimSessions = await listSessions(victim.body.tokens.access.token).expect(httpStatus.OK);

    await request(app)
      .delete(`/v1/auth/sessions/${victimSessions.body.sessions[0].id}`)
      .set('Authorization', `Bearer ${attacker.body.tokens.access.token}`)
      .expect(httpStatus.NOT_FOUND);
  });

  test('rotates tokens within the same session and detects refresh-token reuse', async () => {
    const loginRes = await login(userOne.email, userOne.password).expect(httpStatus.OK);
    const refresh = loginRes.body.tokens.refresh.token;

    const refreshed = await request(app)
      .post('/v1/auth/refresh-tokens')
      .send({ refreshToken: refresh })
      .expect(httpStatus.OK);

    const sessions = await listSessions(refreshed.body.access.token).expect(httpStatus.OK);
    expect(sessions.body.sessions).toHaveLength(1);

    // A genuinely old token (past the bounded simultaneous-refresh grace)
    // is reuse and invalidates this session family.
    const payload = jwt.decode(refresh);
    await ageRotationHistory(payload.sid);
    await requestRefresh(refresh).expect(httpStatus.UNAUTHORIZED);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${refreshed.body.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    expect(await AuditEvent.countDocuments({ action: 'auth.refresh_token_reuse_detected' })).toBe(1);
  });

  test('serializes two concurrent refreshes: one wins, one loses safely, and an unrelated session stays active', async () => {
    const first = await login(userOne.email, userOne.password, 'phone-a').expect(httpStatus.OK);
    const other = await login(userOne.email, userOne.password, 'laptop-b').expect(httpStatus.OK);
    const paused = pauseConcurrentRefreshClaims(2);

    const results = await Promise.all([
      requestRefresh(first.body.tokens.refresh.token),
      requestRefresh(first.body.tokens.refresh.token),
    ]);
    paused.spy.mockRestore();
    expect(paused.waitingCount()).toBe(2);
    expect(results.map((result) => result.status).sort()).toEqual([httpStatus.OK, httpStatus.UNAUTHORIZED]);
    const winner = results.find((result) => result.status === httpStatus.OK);

    expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.REFRESH })).toBe(2);
    await request(app).get('/v1/users/me').set('Authorization', `Bearer ${winner.body.access.token}`).expect(httpStatus.OK);
    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${other.body.tokens.access.token}`)
      .expect(httpStatus.OK);
    expect(await AuditEvent.countDocuments({ action: 'auth.refresh_token_reuse_detected' })).toBe(0);
  });

  test('a refresh racing logout cannot recreate the deleted session', async () => {
    const loginRes = await login(userOne.email, userOne.password).expect(httpStatus.OK);
    const refreshToken = loginRes.body.tokens.refresh.token;
    const payload = jwt.decode(refreshToken);
    const paused = pauseNextRefreshClaim();

    const pending = requestRefresh(refreshToken).then((response) => response);
    await paused.reached.promise;
    await request(app).post('/v1/auth/logout').send({ refreshToken }).expect(httpStatus.NO_CONTENT);
    paused.release.resolve();
    const result = await pending;
    paused.spy.mockRestore();

    expect(result.status).toBe(httpStatus.UNAUTHORIZED);
    expect(await Token.exists({ _id: payload.sid })).toBeNull();
  });

  test('a refresh racing an admin session revoke cannot recreate the deleted session', async () => {
    const loginRes = await login(userOne.email, userOne.password).expect(httpStatus.OK);
    const refreshToken = loginRes.body.tokens.refresh.token;
    const payload = jwt.decode(refreshToken);
    const paused = pauseNextRefreshClaim();

    const pending = requestRefresh(refreshToken).then((response) => response);
    await paused.reached.promise;
    await request(app)
      .delete(`/v1/users/${userOne._id}/sessions/${payload.sid}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);
    paused.release.resolve();
    const result = await pending;
    paused.spy.mockRestore();

    expect(result.status).toBe(httpStatus.UNAUTHORIZED);
    expect(await Token.exists({ _id: payload.sid })).toBeNull();
  });

  test('reuse detection revokes only the affected session family and keeps unrelated sessions active', async () => {
    const first = await login(userOne.email, userOne.password, 'phone-a').expect(httpStatus.OK);
    const other = await login(userOne.email, userOne.password, 'laptop-b').expect(httpStatus.OK);
    const refreshed = await requestRefresh(first.body.tokens.refresh.token).expect(httpStatus.OK);
    const payload = jwt.decode(first.body.tokens.refresh.token);
    await ageRotationHistory(payload.sid);

    await requestRefresh(first.body.tokens.refresh.token).expect(httpStatus.UNAUTHORIZED);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${refreshed.body.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${other.body.tokens.access.token}`)
      .expect(httpStatus.OK);
    expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.REFRESH })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'auth.refresh_token_reuse_detected' })).toBe(1);
  });

  test('lets admins list and revoke another user sessions', async () => {
    const first = await login(userOne.email, userOne.password, 'phone-a').expect(httpStatus.OK);
    const second = await login(userOne.email, userOne.password, 'laptop-b').expect(httpStatus.OK);

    const listed = await request(app)
      .get(`/v1/users/${userOne._id}/sessions`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(listed.body.sessions).toHaveLength(2);

    const phoneSession = listed.body.sessions.find((session) => session.userAgent === 'phone-a');
    await request(app)
      .delete(`/v1/users/${userOne._id}/sessions/${phoneSession.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${first.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.OK);

    const revoked = await request(app)
      .delete(`/v1/users/${userOne._id}/sessions`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(revoked.body.revoked).toBe(1);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${second.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    expect(await AuditEvent.countDocuments({ action: 'user.session_revoked' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'user.sessions_revoked' })).toBe(1);

    await request(app)
      .get(`/v1/users/${userOne._id}/sessions`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });
});
