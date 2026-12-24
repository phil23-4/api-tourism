const request = require('supertest');
const httpStatus = require('http-status');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Token, User } = require('../../src/models');
const { tokenTypes } = require('../../src/config/tokens');
const { authEmailService } = require('../../src/services');
const { hotp } = require('../../src/utils/mfa');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const login = (user) =>
  request(app).post('/v1/auth/login').send({ email: user.email, password: user.password }).expect(httpStatus.OK);
const requestChange = (accessToken, body) =>
  request(app).post('/v1/auth/email-change').set('Authorization', `Bearer ${accessToken}`).send(body);
const confirmChange = (token) => request(app).post('/v1/auth/email-change/confirm').send({ token });
const spyChangeEmails = () => ({
  verification: jest.spyOn(authEmailService, 'enqueueEmailChangeVerificationEmail').mockResolvedValue(),
  notice: jest.spyOn(authEmailService, 'enqueueEmailChangeNoticeEmail').mockResolvedValue(),
});

describe('Verified email-change flow', () => {
  test('keeps the canonical email and verification state while a pending address is verified', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const loginRes = await login(userOne);
    const { token: session } = loginRes.body.tokens.access;
    const emails = spyChangeEmails();
    const newEmail = 'new.address@example.com';

    const res = await requestChange(session, {
      newEmail: ' New.Address@Example.COM ',
      currentPassword: userOne.password,
    }).expect(httpStatus.ACCEPTED);

    expect(res.body).toMatchObject({ status: 'success', pendingEmail: newEmail, expiresAt: expect.any(String) });
    expect(emails.verification).toHaveBeenCalledWith({
      email: newEmail,
      token: expect.any(String),
      userId: userOne._id,
    });
    expect(emails.notice).toHaveBeenCalledWith(
      expect.objectContaining({ email: userOne.email, pendingEmail: newEmail, userId: userOne._id })
    );
    const changeToken = emails.verification.mock.calls[0][0].token;
    expect(jwt.decode(changeToken)).toMatchObject({
      type: tokenTypes.EMAIL_CHANGE,
      email: newEmail,
      sid: jwt.decode(session).sid,
    });
    const tokenDoc = await Token.findOne({ user: userOne._id, type: tokenTypes.EMAIL_CHANGE });
    expect(tokenDoc).not.toBeNull();

    const dbUser = await User.findById(userOne._id);
    expect(dbUser.email).toBe(userOne.email);
    expect(dbUser.isEmailVerified).toBe(true);
    expect(dbUser.pendingEmail).toBe(newEmail);
    expect(dbUser.pendingEmailRequestedAt).toBeInstanceOf(Date);
    expect(dbUser.pendingEmailExpiresAt).toBeInstanceOf(Date);

    const status = await request(app)
      .get('/v1/auth/email-change')
      .set('Authorization', `Bearer ${session}`)
      .expect(httpStatus.OK);
    expect(status.body).toMatchObject({ pendingEmail: newEmail });
  });

  test('rejects unchanged and already-used target addresses after re-authentication', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }, userTwo]);
    const loginRes = await login(userOne);
    const { token } = loginRes.body.tokens.access;

    const unchanged = await requestChange(token, {
      newEmail: userOne.email.toUpperCase(),
      currentPassword: userOne.password,
    }).expect(httpStatus.BAD_REQUEST);
    expect(unchanged.body.errorCode).toBe('EMAIL_UNCHANGED');

    const taken = await requestChange(token, {
      newEmail: userTwo.email,
      currentPassword: userOne.password,
    }).expect(httpStatus.CONFLICT);
    expect(taken.body.errorCode).toBe('EMAIL_TAKEN');
    const user = await User.findById(userOne._id);
    expect(user.pendingEmail).toBeNull();
  });

  test('requires the current password and, when enabled, a current MFA factor', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const loginRes = await login(userOne);
    const { token } = loginRes.body.tokens.access;
    const emails = spyChangeEmails();

    const wrongPassword = await requestChange(token, {
      newEmail: 'wrong-password@example.com',
      currentPassword: 'wrongPassword1',
    }).expect(httpStatus.UNAUTHORIZED);
    expect(wrongPassword.body.errorCode).toBe('INVALID_PASSWORD');
    expect((await User.findById(userOne._id)).pendingEmail).toBeNull();

    const setup = await request(app)
      .post('/v1/auth/mfa/setup')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: userOne.password })
      .expect(httpStatus.OK);
    const code = hotp(setup.body.secret, Math.floor(Date.now() / 1000 / 30));
    const confirmed = await request(app)
      .post('/v1/auth/mfa/confirm')
      .set('Authorization', `Bearer ${token}`)
      .send({ code })
      .expect(httpStatus.OK);

    const missingFactor = await requestChange(token, {
      newEmail: 'missing-factor@example.com',
      currentPassword: userOne.password,
    }).expect(httpStatus.BAD_REQUEST);
    expect(missingFactor.body.errorCode).toBe('MFA_CODE_REQUIRED');

    const invalidFactor = await requestChange(token, {
      newEmail: 'invalid-factor@example.com',
      currentPassword: userOne.password,
      mfaCode: 'not-a-valid-code',
    }).expect(httpStatus.UNAUTHORIZED);
    expect(invalidFactor.body.errorCode).toBe('MFA_CODE_INVALID');

    await requestChange(token, {
      newEmail: 'with-factor@example.com',
      currentPassword: userOne.password,
      mfaCode: confirmed.body.recoveryCodes[0],
    }).expect(httpStatus.ACCEPTED);
    expect((await User.findById(userOne._id)).pendingEmail).toBe('with-factor@example.com');
    expect(emails.verification).toHaveBeenCalledTimes(1);
  });

  test('confirms atomically, invalidates old tokens, and revokes other sessions', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const phone = await login(userOne);
    const laptop = await login(userOne);
    const emails = spyChangeEmails();
    const newEmail = 'confirmed.address@example.com';
    await requestChange(phone.body.tokens.access.token, {
      newEmail,
      currentPassword: userOne.password,
    }).expect(httpStatus.ACCEPTED);
    const [[{ token }]] = emails.verification.mock.calls;
    const expires = new Date(Date.now() + 60 * 60 * 1000);
    await Token.create([
      { token: 'pre-change-verify-token', user: userOne._id, type: tokenTypes.VERIFY_EMAIL, expires },
      { token: 'pre-change-reset-token', user: userOne._id, type: tokenTypes.RESET_PASSWORD, expires },
    ]);

    const confirmed = await confirmChange(token).expect(httpStatus.OK);
    expect(confirmed.body).toMatchObject({
      status: 'success',
      sessionsRevoked: 1,
      user: { email: newEmail, isEmailVerified: true },
    });
    const dbUser = await User.findById(userOne._id);
    expect(dbUser).toMatchObject({
      email: newEmail,
      isEmailVerified: true,
      pendingEmail: null,
      pendingEmailRequestedAt: null,
      pendingEmailExpiresAt: null,
    });
    expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.EMAIL_CHANGE })).toBe(0);
    expect(
      await Token.countDocuments({
        user: userOne._id,
        type: { $in: [tokenTypes.VERIFY_EMAIL, tokenTypes.RESET_PASSWORD] },
      })
    ).toBe(0);
    expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.REFRESH })).toBe(1);

    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${phone.body.tokens.access.token}`)
      .expect(httpStatus.OK);
    await request(app)
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${laptop.body.tokens.access.token}`)
      .expect(httpStatus.UNAUTHORIZED);
    await request(app)
      .post('/v1/auth/login')
      .send({ email: userOne.email, password: userOne.password })
      .expect(httpStatus.UNAUTHORIZED);
    await login({ email: newEmail, password: userOne.password });
    await confirmChange(token).expect(httpStatus.UNAUTHORIZED);

    const audit = await AuditEvent.findOne({ action: 'auth.email_change_completed', resourceId: userOne._id });
    expect(audit.metadata).toMatchObject({ fromEmail: userOne.email, toEmail: newEmail, sessionsRevoked: 1 });
  });

  test('cancels a pending change and invalidates its link', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const loginRes = await login(userOne);
    const { token } = loginRes.body.tokens.access;
    const emails = spyChangeEmails();
    await requestChange(token, { newEmail: 'cancelled@example.com', currentPassword: userOne.password }).expect(
      httpStatus.ACCEPTED
    );
    const changeToken = emails.verification.mock.calls[0][0].token;

    await request(app).delete('/v1/auth/email-change').set('Authorization', `Bearer ${token}`).expect(httpStatus.NO_CONTENT);
    expect((await User.findById(userOne._id)).pendingEmail).toBeNull();
    expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.EMAIL_CHANGE })).toBe(0);
    expect(await AuditEvent.countDocuments({ action: 'auth.email_change_cancelled', resourceId: userOne._id })).toBe(1);
    await confirmChange(changeToken).expect(httpStatus.UNAUTHORIZED);
    expect((await User.findById(userOne._id)).email).toBe(userOne.email);
  });

  test('password change clears a pending email change and its token', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const loginRes = await login(userOne);
    const { token } = loginRes.body.tokens.access;
    const emails = spyChangeEmails();
    await requestChange(token, { newEmail: 'password-cleared@example.com', currentPassword: userOne.password }).expect(
      httpStatus.ACCEPTED
    );
    const changeToken = emails.verification.mock.calls[0][0].token;

    await request(app)
      .patch('/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: userOne.password, password: 'newPassword1' })
      .expect(httpStatus.OK);

    const user = await User.findById(userOne._id);
    expect(user.pendingEmail).toBeNull();
    expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.EMAIL_CHANGE })).toBe(0);
    await confirmChange(changeToken).expect(httpStatus.UNAUTHORIZED);
    await login({ email: userOne.email, password: 'newPassword1' });
  });

  test('a replacement request invalidates the earlier link and returns a new pending address', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const loginRes = await login(userOne);
    const { token } = loginRes.body.tokens.access;
    const emails = spyChangeEmails();
    const first = await requestChange(token, {
      newEmail: 'first-pending@example.com',
      currentPassword: userOne.password,
    }).expect(httpStatus.ACCEPTED);
    const firstToken = emails.verification.mock.calls[0][0].token;
    expect(first.body.pendingEmail).toBe('first-pending@example.com');

    const second = await requestChange(token, {
      newEmail: 'second-pending@example.com',
      currentPassword: userOne.password,
    }).expect(httpStatus.ACCEPTED);
    const secondToken = emails.verification.mock.calls[1][0].token;
    expect(second.body.pendingEmail).toBe('second-pending@example.com');

    await confirmChange(firstToken).expect(httpStatus.UNAUTHORIZED);
    expect((await User.findById(userOne._id)).pendingEmail).toBe('second-pending@example.com');
    await confirmChange(secondToken).expect(httpStatus.OK);
    expect((await User.findById(userOne._id)).email).toBe('second-pending@example.com');
  });

  test('rejects an expired pending-email window before consuming the token', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const loginRes = await login(userOne);
    const emails = spyChangeEmails();
    await requestChange(loginRes.body.tokens.access.token, {
      newEmail: 'expired-pending@example.com',
      currentPassword: userOne.password,
    }).expect(httpStatus.ACCEPTED);
    const [[{ token }]] = emails.verification.mock.calls;
    await User.updateOne({ _id: userOne._id }, { $set: { pendingEmailExpiresAt: new Date(Date.now() - 1000) } });

    await confirmChange(token).expect(httpStatus.UNAUTHORIZED);
    expect((await User.findById(userOne._id)).email).toBe(userOne.email);
    expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.EMAIL_CHANGE })).toBe(1);
  });

  test('an administrator can request a change only after re-authenticating and the mailbox still verifies', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }, admin]);
    const emails = spyChangeEmails();
    const newEmail = 'admin-requested@example.com';

    const wrong = await request(app)
      .post(`/v1/users/${userOne._id}/email-change`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ newEmail, currentPassword: 'wrongPassword1' })
      .expect(httpStatus.UNAUTHORIZED);
    expect(wrong.body.errorCode).toBe('INVALID_PASSWORD');

    await request(app)
      .post(`/v1/users/${userOne._id}/email-change`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ newEmail, currentPassword: admin.password })
      .expect(httpStatus.ACCEPTED);
    expect((await User.findById(userOne._id)).email).toBe(userOne.email);
    expect((await User.findById(userOne._id)).pendingEmail).toBe(newEmail);
    const [[{ token }]] = emails.verification.mock.calls;
    const audit = await AuditEvent.findOne({ action: 'auth.email_change_requested', resourceId: userOne._id });
    expect(audit.metadata).toMatchObject({ pendingEmail: newEmail, adminInitiated: true });

    await confirmChange(token).expect(httpStatus.OK);
    expect((await User.findById(userOne._id)).email).toBe(newEmail);
  });

  test('the legacy PATCH route never writes an administrator-supplied email directly', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }, admin]);
    const res = await request(app)
      .patch(`/v1/users/${userOne._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ email: 'legacy-admin-email@example.com' })
      .expect(httpStatus.BAD_REQUEST);
    expect(res.body.errorCode).toBe('EMAIL_CHANGE_REQUIRES_VERIFICATION');
    const user = await User.findById(userOne._id);
    expect(user.email).toBe(userOne.email);
    expect(user.pendingEmail).toBeNull();
  });
});
