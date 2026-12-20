const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { MfaCredential, User } = require('../../src/models');
const mfaService = require('../../src/services/mfa.service');
const securityPolicyService = require('../../src/services/securityPolicy.service');
const { hotp } = require('../../src/utils/mfa');
const { insertUsers, admin } = require('../fixtures/user.fixture');

setupTestDB();

const codeFor = (secret) => hotp(secret, Math.floor(Date.now() / 1000 / 30));

const login = (email, password) => request(app).post('/v1/auth/login').send({ email, password });

describe('MFA (TOTP) lifecycle', () => {
  test('enrolls, requires a challenge at login, consumes recovery codes, and disables', async () => {
    await insertUsers([admin]);
    const firstLogin = await login(admin.email, admin.password).expect(httpStatus.OK);
    const accessToken = firstLogin.body.tokens.access.token;

    await request(app)
      .post('/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: 'wrongPassword1' })
      .expect(httpStatus.UNAUTHORIZED);

    const setup = await request(app)
      .post('/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: admin.password })
      .expect(httpStatus.OK);
    expect(setup.body.otpauthUrl).toContain('otpauth://totp/');
    expect(setup.body.secret).toBeTruthy();

    const code = codeFor(setup.body.secret);
    const confirmed = await request(app)
      .post('/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code })
      .expect(httpStatus.OK);
    expect(confirmed.body.enabled).toBe(true);
    expect(confirmed.body.recoveryCodes).toHaveLength(10);
    const recoveryCode = confirmed.body.recoveryCodes[0];

    const credential = await MfaCredential.findOne({ user: admin._id }).select('+secret +recoveryCodeHashes');
    expect(credential.enabled).toBe(true);
    expect(credential.secret).not.toBe(setup.body.secret);
    expect(credential.recoveryCodeHashes).not.toContain(recoveryCode);

    const challenged = await login(admin.email, admin.password).expect(httpStatus.ACCEPTED);
    expect(challenged.body).toMatchObject({
      mfaRequired: true,
      mfaToken: expect.any(String),
      expiresAt: expect.any(String),
    });
    expect(challenged.body.tokens).toBeUndefined();

    const verified = await request(app)
      .post('/v1/auth/mfa/verify')
      .send({ mfaToken: challenged.body.mfaToken, code })
      .expect(httpStatus.OK);
    expect(verified.body.tokens.access.token).toBeTruthy();

    const replayChallenge = await login(admin.email, admin.password).expect(httpStatus.ACCEPTED);
    const replay = await request(app)
      .post('/v1/auth/mfa/verify')
      .send({ mfaToken: replayChallenge.body.mfaToken, code })
      .expect(httpStatus.UNAUTHORIZED);
    expect(replay.body.errorCode).toBe('MFA_CODE_INVALID');

    const recovery = await request(app)
      .post('/v1/auth/mfa/verify')
      .send({ mfaToken: replayChallenge.body.mfaToken, code: recoveryCode })
      .expect(httpStatus.OK);
    const status = await request(app)
      .get('/v1/auth/mfa/status')
      .set('Authorization', `Bearer ${recovery.body.tokens.access.token}`)
      .expect(httpStatus.OK);
    expect(status.body.mfa).toMatchObject({ enabled: true, recoveryCodesRemaining: 9 });

    const nextRecovery = confirmed.body.recoveryCodes[1];
    await request(app)
      .post('/v1/auth/mfa/disable')
      .set('Authorization', `Bearer ${recovery.body.tokens.access.token}`)
      .send({ password: admin.password, code: nextRecovery })
      .expect(httpStatus.OK);
    expect(await MfaCredential.exists({ user: admin._id })).toBeNull();
    await login(admin.email, admin.password).expect(httpStatus.OK);
  });

  test('requires enrollment for configured roles while allowing MFA setup routes', async () => {
    await insertUsers([admin]);
    await securityPolicyService.updatePolicy({ mfa: { requiredRoles: ['admin'] } });

    const loginResponse = await login(admin.email, admin.password).expect(httpStatus.OK);
    expect(loginResponse.body.mfaEnrollmentRequired).toBe(true);
    const accessToken = loginResponse.body.tokens.access.token;

    const blocked = await request(app)
      .get('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(httpStatus.FORBIDDEN);
    expect(blocked.body.errorCode).toBe('MFA_ENROLLMENT_REQUIRED');

    const setup = await request(app)
      .post('/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: admin.password })
      .expect(httpStatus.OK);
    const code = codeFor(setup.body.secret);
    await request(app)
      .post('/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code })
      .expect(httpStatus.OK);

    await request(app).get('/v1/admin/security/policy').set('Authorization', `Bearer ${accessToken}`).expect(httpStatus.OK);

    const disable = await request(app)
      .post('/v1/auth/mfa/disable')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: admin.password, code })
      .expect(httpStatus.CONFLICT);
    expect(disable.body.errorCode).toBe('MFA_REQUIRED_BY_POLICY');
  });

  test('exhausts a challenge after the configured number of attempts', async () => {
    await insertUsers([admin]);
    await securityPolicyService.updatePolicy({ mfa: { maxAttempts: 2 } });
    const setup = await mfaService.startSetup({ user: await User.findById(admin._id), password: admin.password });
    await mfaService.confirmSetup({ user: await User.findById(admin._id), code: codeFor(setup.secret) });
    const challenge = await mfaService.createLoginChallenge({ user: await User.findById(admin._id) });

    await request(app)
      .post('/v1/auth/mfa/verify')
      .send({ mfaToken: challenge.mfaToken, code: '000000' })
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .post('/v1/auth/mfa/verify')
      .send({ mfaToken: challenge.mfaToken, code: '000000' })
      .expect(httpStatus.UNAUTHORIZED);
    const exhausted = await request(app)
      .post('/v1/auth/mfa/verify')
      .send({ mfaToken: challenge.mfaToken, code: '000000' })
      .expect(httpStatus.UNAUTHORIZED);
    expect(exhausted.body.errorCode).toBe('MFA_CHALLENGE_EXHAUSTED');
  });
});
