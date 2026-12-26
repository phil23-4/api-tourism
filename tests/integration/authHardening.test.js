/* eslint-disable no-await-in-loop */
const request = require('supertest');
const httpStatus = require('http-status');
const bcrypt = require('bcryptjs');
const moment = require('moment');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { AuthThrottle, JobLock, Notification, SecurityPolicy, Token, User } = require('../../src/models');
const {
  authAbuseService,
  notificationService,
  securityPolicyService,
  softDeleteService,
  tokenService,
  userService,
} = require('../../src/services');
const { tokenTypes } = require('../../src/config/tokens');
const emailService = require('../../src/services/email.service');
const { MongoRateLimitStore } = require('../../src/utils/mongoRateLimitStore');
const { hotp } = require('../../src/utils/mfa');
const { userOne, admin, adminTwo, insertUsers, generateUsername } = require('../fixtures/user.fixture');

setupTestDB();

const loginRequest = (email, password) => request(app).post('/v1/auth/login').send({ email, password });
const codeFor = (secret) => hotp(secret, Math.floor(Date.now() / 1000 / 30));

describe('Auth hardening controls', () => {
  test('the shared Mongo rate-limit store is atomic across independent instances', async () => {
    const first = new MongoRateLimitStore('hardening-test', 60 * 1000);
    const second = new MongoRateLimitStore('hardening-test', 60 * 1000);

    expect((await first.increment('client')).totalHits).toBe(1);
    const concurrent = await Promise.all([first.increment('client'), second.increment('client')]);
    expect(concurrent.map((entry) => entry.totalHits).sort()).toEqual([2, 3]);
    expect((await second.increment('client')).totalHits).toBe(4);
    await first.decrement('client');
    expect((await second.increment('client')).totalHits).toBe(4);
    await first.resetKey('client');
    expect((await second.increment('client')).totalHits).toBe(1);
  });

  test('account failures generate exponential delays rather than a fixed lockout', async () => {
    const delays = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const seconds = await authAbuseService.recordAttempt('login', { account: 'exponential@example.com' });
      if (seconds) delays.push(seconds);
    }
    expect(delays[0]).toBe(30);
    expect(delays[1]).toBeGreaterThan(delays[0]);

    const states = await authAbuseService.getState('login', { account: 'exponential@example.com' });
    expect(states[0].failures).toBe(6);
    expect(states[0].blockedUntil).toBeInstanceOf(Date);
  });

  test('password login uses account+IP state and returns a retry hint when blocked', async () => {
    await insertUsers([userOne]);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await loginRequest(userOne.email, 'wrongPassword1').expect(httpStatus.UNAUTHORIZED);
    }
    const states = await AuthThrottle.find({ scope: 'login' }).lean();
    expect(states).toHaveLength(2);
    expect(states.every((state) => /^[a-f0-9]{64}$/.test(state.key))).toBe(true);
    expect(await authAbuseService.getState('login', { account: userOne.email })).toHaveLength(1);

    const blocked = await loginRequest(userOne.email, userOne.password).expect(httpStatus.TOO_MANY_REQUESTS);
    expect(blocked.body).toMatchObject({ errorCode: 'RATE_LIMITED', details: { retryAfterSeconds: expect.any(Number) } });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('forgot-password is success-counted and keyed by normalized email and IP', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    jest.spyOn(emailService, 'sendEmail').mockResolvedValue();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app)
        .post('/v1/auth/forgot-password')
        .send({ email: attempt % 2 ? ` ${userOne.email.toUpperCase()} ` : userOne.email })
        .expect(httpStatus.NO_CONTENT);
    }

    const blocked = await request(app)
      .post('/v1/auth/forgot-password')
      .send({ email: userOne.email })
      .expect(httpStatus.TOO_MANY_REQUESTS);
    expect(blocked.body.errorCode).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    expect(await Notification.countDocuments({ type: 'auth.password_reset', recipient: userOne.email })).toBe(5);
    expect(await Notification.countDocuments({ type: 'auth.password_reset' })).toBe(5);
    expect(await authAbuseService.getState('forgot-password', { account: userOne.email })).toHaveLength(1);
    expect(await AuthThrottle.find({ scope: 'forgot-password' }).lean()).toHaveLength(2);
  });

  test('verification resend is success-counted and stores each message in the outbox', async () => {
    await insertUsers([userOne]);
    jest.spyOn(emailService, 'sendEmail').mockResolvedValue();
    const loggedIn = await loginRequest(userOne.email, userOne.password).expect(httpStatus.OK);
    const access = loggedIn.body.tokens.access.token;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app)
        .post('/v1/auth/send-verification-email')
        .set('Authorization', `Bearer ${access}`)
        .expect(httpStatus.NO_CONTENT);
    }
    const blocked = await request(app)
      .post('/v1/auth/send-verification-email')
      .set('Authorization', `Bearer ${access}`)
      .expect(httpStatus.TOO_MANY_REQUESTS);
    expect(blocked.body.errorCode).toBe('RATE_LIMITED');
    expect(await Notification.countDocuments({ type: 'auth.verify_email', recipient: userOne.email })).toBe(5);
    expect(await Notification.countDocuments({ type: 'auth.verify_email' })).toBe(5);
  });

  test('auth mail is delivered immediately once and the worker does not send it again', async () => {
    await insertUsers([userOne]);
    const sendEmail = jest.spyOn(emailService, 'sendEmail').mockResolvedValue();
    const loggedIn = await loginRequest(userOne.email, userOne.password).expect(httpStatus.OK);
    await request(app)
      .post('/v1/auth/send-verification-email')
      .set('Authorization', `Bearer ${loggedIn.body.tokens.access.token}`)
      .expect(httpStatus.NO_CONTENT);

    const notification = await Notification.findOne({ type: 'auth.verify_email', recipient: userOne.email });
    expect(notification).toMatchObject({
      status: 'sent',
      template: 'auth.verify_email',
      channel: 'email',
      attempts: 1,
    });
    expect(notification.payload.token).toEqual(expect.any(String));
    expect(notification.sentAt).toBeInstanceOf(Date);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(
      userOne.email,
      'Email Verification',
      expect.stringContaining('/verify-email?token='),
      expect.stringContaining('Verify email address')
    );

    const result = await notificationService.processPending();
    expect(result).toMatchObject({ sent: 0, processed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  test('a failed immediate auth delivery stays pending for the worker to retry', async () => {
    await insertUsers([userOne]);
    const sendEmail = jest
      .spyOn(emailService, 'sendEmail')
      .mockRejectedValueOnce(new Error('SMTP unavailable'))
      .mockResolvedValueOnce();
    const loggedIn = await loginRequest(userOne.email, userOne.password).expect(httpStatus.OK);

    await request(app)
      .post('/v1/auth/send-verification-email')
      .set('Authorization', `Bearer ${loggedIn.body.tokens.access.token}`)
      .expect(httpStatus.NO_CONTENT);

    const notification = await Notification.findOne({ type: 'auth.verify_email', recipient: userOne.email });
    expect(notification).toMatchObject({ status: 'pending', attempts: 1 });
    expect(notification.lastError).toContain('SMTP unavailable');
    expect(sendEmail).toHaveBeenCalledTimes(1);

    await Notification.updateOne({ _id: notification._id }, { $set: { nextAttemptAt: new Date(Date.now() - 1000) } });
    const result = await notificationService.processPending();

    expect(result).toMatchObject({ sent: 1, processed: 1 });
    expect((await Notification.findById(notification._id)).status).toBe('sent');
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  test('the outbox skips auth links whose token has already expired', async () => {
    await insertUsers([userOne]);
    const sendEmail = jest.spyOn(emailService, 'sendEmail').mockResolvedValue();
    const expires = moment().subtract(1, 'minute');
    const token = tokenService.generateToken(userOne._id, expires, tokenTypes.VERIFY_EMAIL);
    await tokenService.saveToken(token, userOne._id, expires, tokenTypes.VERIFY_EMAIL);
    const notification = await Notification.create({
      type: 'auth.verify_email',
      channel: 'email',
      recipient: userOne.email,
      template: 'auth.verify_email',
      payload: { token },
      dedupeKey: 'test:expired-auth-link',
      respectPreferences: false,
      user: userOne._id,
    });

    const result = await notificationService.processPending();

    expect(result).toMatchObject({ sent: 0, skipped: 1 });
    expect(sendEmail).not.toHaveBeenCalled();
    const skipped = await Notification.findById(notification._id);
    expect(skipped.status).toBe('skipped');
    expect(skipped.lastError).toContain('expired or no longer valid');
  });

  test('the outbox skips auth links whose single-use token was already consumed', async () => {
    await insertUsers([userOne]);
    const sendEmail = jest.spyOn(emailService, 'sendEmail').mockResolvedValue();
    const user = await User.findById(userOne._id);
    const token = await tokenService.generateVerifyEmailToken(user);
    await Token.deleteMany({ user: userOne._id, type: tokenTypes.VERIFY_EMAIL });
    const notification = await Notification.create({
      type: 'auth.verify_email',
      channel: 'email',
      recipient: userOne.email,
      template: 'auth.verify_email',
      payload: { token },
      dedupeKey: 'test:consumed-auth-link',
      respectPreferences: false,
      user: userOne._id,
    });

    const result = await notificationService.processPending();

    expect(result).toMatchObject({ sent: 0, skipped: 1 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await Notification.findById(notification._id)).status).toBe('skipped');
  });

  test('MFA failures persist across new challenges and a successful re-enrollment clears them', async () => {
    await insertUsers([admin]);
    const firstLogin = await loginRequest(admin.email, admin.password).expect(httpStatus.OK);
    const access = firstLogin.body.tokens.access.token;
    const setup = await request(app)
      .post('/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${access}`)
      .send({ password: admin.password })
      .expect(httpStatus.OK);
    const confirmed = await request(app)
      .post('/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${access}`)
      .send({ code: codeFor(setup.body.secret) })
      .expect(httpStatus.OK);
    const recoveryCode = confirmed.body.recoveryCodes[0];

    const challengeLogin = await loginRequest(admin.email, admin.password).expect(httpStatus.ACCEPTED);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app)
        .post('/v1/auth/mfa/verify')
        .send({ mfaToken: challengeLogin.body.mfaToken, code: 'invalid-code' })
        .expect(httpStatus.UNAUTHORIZED);
    }
    const [failedState] = await authAbuseService.getState('mfa-verify', { account: admin.email });
    expect(failedState.failures).toBe(5);
    expect(failedState.blockedUntil).toBeInstanceOf(Date);

    const blockedLogin = await loginRequest(admin.email, admin.password).expect(httpStatus.TOO_MANY_REQUESTS);
    expect(blockedLogin.body.errorCode).toBe('RATE_LIMITED');

    await request(app)
      .post('/v1/auth/mfa/disable')
      .set('Authorization', `Bearer ${access}`)
      .send({ password: admin.password, code: recoveryCode })
      .expect(httpStatus.OK);
    const reenrolled = await request(app)
      .post('/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${access}`)
      .send({ password: admin.password })
      .expect(httpStatus.OK);
    await request(app)
      .post('/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${access}`)
      .send({ code: codeFor(reenrolled.body.secret) })
      .expect(httpStatus.OK);
    expect(await authAbuseService.getState('mfa-verify', { account: admin.email })).toHaveLength(0);

    const afterReenroll = await loginRequest(admin.email, admin.password).expect(httpStatus.ACCEPTED);
    expect(afterReenroll.body.mfaRequired).toBe(true);
  });

  test('password hashing uses the configured cost and enforces the 72-byte boundary', async () => {
    const password72 = `A1${'x'.repeat(70)}`;
    const password73 = `${password72}y`;
    const email = `long-password-${Date.now()}@example.com`;
    await request(app)
      .post('/v1/auth/register')
      .send({ username: generateUsername(), email, password: password73 })
      .expect(httpStatus.BAD_REQUEST);
    await request(app)
      .post('/v1/auth/register')
      .send({ username: generateUsername(), email, password: password72 })
      .expect(httpStatus.ACCEPTED);

    const user = await User.findOne({ email });
    expect(bcrypt.getRounds(user.password)).toBe(config.auth.passwordHashCost);
    await loginRequest(email, password72).expect(httpStatus.OK);
    await loginRequest(email, `${password72}z`).expect(httpStatus.BAD_REQUEST);
  });

  test('unknown-account login performs a dummy bcrypt comparison', async () => {
    const compare = jest.spyOn(bcrypt, 'compare');
    await loginRequest('missing-account@example.com', 'not-the-password1').expect(httpStatus.UNAUTHORIZED);
    expect(compare).toHaveBeenCalledTimes(1);
    expect(compare.mock.calls[0][1]).toMatch(/^\$2[aby]\$/);
    compare.mockRestore();
  });

  test('production policy requires admin MFA by default even with an old empty stored policy', async () => {
    const originalEnv = config.env;
    config.env = 'production';
    try {
      await SecurityPolicy.create({ key: 'default', mfa: { requiredRoles: [], challengeExpiryMinutes: 5, maxAttempts: 5 } });
      const policy = await securityPolicyService.getPolicy();
      expect(policy.mfa.requiredRoles).toContain('admin');
      const updated = await securityPolicyService.updatePolicy({ mfa: { requiredRoles: [] } });
      expect(updated.mfa.requiredRoles).toContain('admin');
    } finally {
      config.env = originalEnv;
    }
  });

  test('the last role manager cannot be deactivated or soft-deleted', async () => {
    await insertUsers([admin]);
    await expect(userService.deactivateUser(admin._id)).rejects.toMatchObject({ errorCode: 'LAST_ADMIN' });
    await expect(
      softDeleteService.deleteResource({
        type: 'user',
        id: admin._id,
        actor: admin,
        reason: 'test last manager',
        requestId: 'auth4:delete-last-manager',
      })
    ).rejects.toMatchObject({ errorCode: 'LAST_ADMIN' });
    const stored = await User.findById(admin._id).select('+active');
    expect(stored).toMatchObject({ active: true, deletedAt: null });
    expect(await JobLock.countDocuments({ key: 'auth:last-role-manager' })).toBe(0);
  });

  test('concurrent removal of two role managers cannot leave zero active managers', async () => {
    await insertUsers([admin, adminTwo]);
    const attempts = await Promise.allSettled([
      userService.updateUserRole(admin._id, 'user', null),
      userService.updateUserRole(adminTwo._id, 'user', null),
    ]);
    expect(attempts.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.find((entry) => entry.status === 'rejected');
    expect(rejected.reason.errorCode).toBe('LAST_ADMIN');
    expect(await User.countDocuments({ role: 'admin', active: { $ne: false }, deletedAt: null })).toBe(1);
  });
});
