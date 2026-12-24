const request = require('supertest');
const faker = require('faker');
const httpStatus = require('http-status');
const httpMocks = require('node-mocks-http');
const moment = require('moment');
const bcrypt = require('bcryptjs');
const app = require('../../src/app');
const config = require('../../src/config/config');
const auth = require('../../src/middlewares/auth');
const { tokenService, emailService, authEmailService, emailChangeService } = require('../../src/services');
const ApiError = require('../../src/utils/ApiError');
const setupTestDB = require('../utils/setupTestDB');
const { User, Token } = require('../../src/models');
const { roleRights } = require('../../src/config/roles');
const { tokenTypes } = require('../../src/config/tokens');
const { userOne, admin, insertUsers, generateUsername } = require('../fixtures/user.fixture');
const { userOneAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Auth routes', () => {
  const GENERIC_REGISTER_BODY = {
    status: 'success',
    message: 'Check your inbox for the next steps.',
  };

  describe('POST /v1/auth/register', () => {
    let newUser;
    beforeEach(() => {
      newUser = {
        username: generateUsername(),
        email: faker.internet.email().toLowerCase(),
        password: 'password1',
      };
    });

    test('should return 202, create the user, and email a verification link', async () => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();
      const sendVerificationEmailSpy = jest.spyOn(authEmailService, 'enqueueVerificationEmail');

      const res = await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.ACCEPTED);

      expect(res.body).toEqual(GENERIC_REGISTER_BODY);

      const dbUser = await User.findOne({ email: newUser.email });
      expect(dbUser).toBeDefined();
      expect(dbUser.password).not.toBe(newUser.password);
      expect(dbUser).toMatchObject({
        username: newUser.username,
        email: newUser.email,
        role: 'user',
        isEmailVerified: false,
      });
      expect(await Token.countDocuments({ type: tokenTypes.REFRESH })).toBe(0);

      expect(sendVerificationEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: newUser.email, token: expect.any(String) })
      );
    });

    test('should return 400 error if email is invalid', async () => {
      newUser.email = 'invalidEmail';

      await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the email exceeds 254 characters', async () => {
      newUser.email = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'b'.repeat(63)}.${'b'.repeat(63)}.com`;
      expect(newUser.email.length).toBeGreaterThan(254);

      await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the username is shorter than 3 or longer than 30 characters', async () => {
      await request(app)
        .post('/v1/auth/register')
        .send({ ...newUser, username: 'ab' })
        .expect(httpStatus.BAD_REQUEST);

      await request(app)
        .post('/v1/auth/register')
        .send({ ...newUser, username: 'a'.repeat(31) })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should accept the username at the 3 and 30 character bounds', async () => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();

      await request(app)
        .post('/v1/auth/register')
        .send({ ...newUser, username: 'abc', email: 'min-bound@example.com' })
        .expect(httpStatus.ACCEPTED);

      await request(app)
        .post('/v1/auth/register')
        .send({ ...newUser, username: 'a'.repeat(30), email: 'max-bound@example.com' })
        .expect(httpStatus.ACCEPTED);
    });

    test('should trim the username and lowercase the email before saving', async () => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();
      const { email } = newUser;

      await request(app)
        .post('/v1/auth/register')
        .send({
          ...newUser,
          username: `  ${newUser.username}  `,
          email: `  ${email.toUpperCase()}  `,
        })
        .expect(httpStatus.ACCEPTED);

      const dbUser = await User.findOne({ email });
      expect(dbUser).toMatchObject({ username: newUser.username, email });
    });

    test('should answer a taken email with the same 202 and email the owner', async () => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();
      const sendVerificationEmailSpy = jest.spyOn(authEmailService, 'enqueueVerificationEmail');
      await insertUsers([userOne]);
      newUser.email = userOne.email;

      const res = await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.ACCEPTED);

      expect(res.body).toEqual(GENERIC_REGISTER_BODY);
      expect(await User.countDocuments({ email: userOne.email })).toBe(1);
      expect(await Token.countDocuments({ type: tokenTypes.REFRESH })).toBe(0);
      expect(sendVerificationEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
    });

    test('should email a sign-in and reset link when the registered account is verified', async () => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();
      const sendAccountExistsEmailSpy = jest.spyOn(authEmailService, 'enqueueAccountExistsEmail');
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      newUser.email = userOne.email;

      const res = await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.ACCEPTED);

      expect(res.body).toEqual(GENERIC_REGISTER_BODY);
      expect(sendAccountExistsEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
    });

    test('should email a restore link for a soft-deleted account without recreating it', async () => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();
      const sendAccountRestoreEmailSpy = jest.spyOn(authEmailService, 'enqueueAccountRestoreEmail');
      await insertUsers([userOne]);
      await User.updateOne({ _id: userOne._id }, { $set: { deletedAt: new Date(), active: false } });
      newUser.email = userOne.email;

      const res = await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.ACCEPTED);

      expect(res.body).toEqual(GENERIC_REGISTER_BODY);
      expect(sendAccountRestoreEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );

      const users = await User.find({ email: userOne.email }).setOptions({ includeDeleted: true });
      expect(users).toHaveLength(1);
      expect(users[0].deletedAt).toBeInstanceOf(Date);
      expect(await Token.countDocuments({ type: tokenTypes.REFRESH })).toBe(0);
    });

    test('should return 409 USERNAME_TAKEN for a taken username before checking the email', async () => {
      const sendVerificationEmailSpy = jest.spyOn(authEmailService, 'enqueueVerificationEmail');
      await insertUsers([userOne]);
      newUser.username = userOne.username;

      const res = await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.CONFLICT);

      expect(res.body).toMatchObject({ code: httpStatus.CONFLICT, errorCode: 'USERNAME_TAKEN' });
      expect(sendVerificationEmailSpy).not.toHaveBeenCalled();
    });

    test('should return 400 error if password length is less than 8 characters', async () => {
      newUser.password = 'passwo1';

      await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 error if password does not contain both letters and numbers', async () => {
      newUser.password = 'password';

      await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.BAD_REQUEST);

      newUser.password = '11111111';

      await request(app).post('/v1/auth/register').send(newUser).expect(httpStatus.BAD_REQUEST);
    });
  });

  describe('POST /v1/auth/login', () => {
    test('should treat a malformed email as invalid credentials and return 401', async () => {
      const res = await request(app)
        .post('/v1/auth/login')
        .send({ email: 'not-an-email', password: 'password1' })
        .expect(httpStatus.UNAUTHORIZED);

      expect(res.body).toMatchObject({ message: 'Incorrect email or password' });
    });

    test('should return 200 and login user if email and password match', async () => {
      await insertUsers([userOne]);
      const loginCredentials = {
        email: userOne.email,
        password: userOne.password,
      };

      const res = await request(app).post('/v1/auth/login').send(loginCredentials).expect(httpStatus.OK);

      expect(res.body.user).toEqual({
        id: expect.anything(),
        username: userOne.username,
        email: userOne.email,
        role: userOne.role,
        isEmailVerified: userOne.isEmailVerified,
        pendingEmail: null,
        pendingEmailRequestedAt: null,
        pendingEmailExpiresAt: null,
      });

      expect(res.body.tokens).toEqual({
        access: { token: expect.anything(), expires: expect.anything() },
        refresh: { token: expect.anything(), expires: expect.anything() },
      });
    });

    test('allows an unverified account to log in and exposes its verification state', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: false }]);
      const res = await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: userOne.password })
        .expect(httpStatus.OK);
      expect(res.body.user.isEmailVerified).toBe(false);
      expect(res.body.tokens.access.token).toBeTruthy();
    });

    test('should return 401 error if there are no users with that email', async () => {
      const loginCredentials = {
        email: userOne.email,
        password: userOne.password,
      };

      const res = await request(app).post('/v1/auth/login').send(loginCredentials).expect(httpStatus.UNAUTHORIZED);

      expect(res.body).toEqual({
        code: httpStatus.UNAUTHORIZED,
        errorCode: 'UNAUTHORIZED',
        message: 'Incorrect email or password',
      });
    });

    test('should return 401 error if password is wrong', async () => {
      await insertUsers([userOne]);
      const loginCredentials = {
        email: userOne.email,
        password: 'wrongPassword1',
      };

      const res = await request(app).post('/v1/auth/login').send(loginCredentials).expect(httpStatus.UNAUTHORIZED);

      expect(res.body).toEqual({
        code: httpStatus.UNAUTHORIZED,
        errorCode: 'UNAUTHORIZED',
        message: 'Incorrect email or password',
      });
    });
  });

  describe('POST /v1/auth/logout', () => {
    test('should return 204 if refresh token is valid', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH);

      await request(app).post('/v1/auth/logout').send({ refreshToken }).expect(httpStatus.NO_CONTENT);

      const dbRefreshTokenDoc = await Token.findOne({ token: refreshToken });
      expect(dbRefreshTokenDoc).toBe(null);
    });

    test('should return 400 error if refresh token is missing from request body', async () => {
      await request(app).post('/v1/auth/logout').send().expect(httpStatus.BAD_REQUEST);
    });

    test('should return 404 error if refresh token is not found in the database', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);

      await request(app).post('/v1/auth/logout').send({ refreshToken }).expect(httpStatus.NOT_FOUND);
    });

    test('should return 404 error if refresh token is blacklisted', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH, true);

      await request(app).post('/v1/auth/logout').send({ refreshToken }).expect(httpStatus.NOT_FOUND);
    });
  });

  describe('POST /v1/auth/refresh-tokens', () => {
    test('should return 200 and new auth tokens if refresh token is valid', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH);

      const res = await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.OK);

      expect(res.body).toEqual({
        access: { token: expect.anything(), expires: expect.anything() },
        refresh: { token: expect.anything(), expires: expect.anything() },
      });

      const dbRefreshTokenDoc = await Token.findOne({ token: res.body.refresh.token });
      expect(dbRefreshTokenDoc).toMatchObject({ type: tokenTypes.REFRESH, user: userOne._id, blacklisted: false });

      const dbRefreshTokenCount = await Token.countDocuments();
      expect(dbRefreshTokenCount).toBe(1);
    });

    test('should reject a refresh token that has already been rotated', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH);

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.OK);
      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 400 error if refresh token is missing from request body', async () => {
      await request(app).post('/v1/auth/refresh-tokens').send().expect(httpStatus.BAD_REQUEST);
    });

    test('should return 401 error if refresh token is signed using an invalid secret', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH, 'invalidSecret');
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH);

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 error if refresh token is not found in the database', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 error if refresh token is blacklisted', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH, true);

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 error if refresh token is expired', async () => {
      await insertUsers([userOne]);
      const expires = moment().subtract(1, 'minutes');
      const refreshToken = tokenService.generateToken(userOne._id, expires);
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH);

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 error if user is not found', async () => {
      const expires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, expires, tokenTypes.REFRESH);

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
    });
  });

  describe('POST /v1/auth/forgot-password', () => {
    beforeEach(() => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();
    });

    test('should return 204 and send reset password email to the user', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      const sendResetPasswordEmailSpy = jest.spyOn(authEmailService, 'enqueuePasswordResetEmail');

      await request(app).post('/v1/auth/forgot-password').send({ email: userOne.email }).expect(httpStatus.NO_CONTENT);

      expect(sendResetPasswordEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
      const resetPasswordToken = sendResetPasswordEmailSpy.mock.calls[0][0].token;
      const dbResetPasswordTokenDoc = await Token.findOne({ token: resetPasswordToken, user: userOne._id });
      expect(dbResetPasswordTokenDoc).toBeDefined();
    });

    test('should return 400 if email is missing', async () => {
      await insertUsers([userOne]);

      await request(app).post('/v1/auth/forgot-password').send().expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the email exceeds 254 characters', async () => {
      await request(app)
        .post('/v1/auth/forgot-password')
        .send({ email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'b'.repeat(63)}.${'b'.repeat(63)}.com` })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should trim and lowercase the email before looking it up', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      const sendResetPasswordEmailSpy = jest.spyOn(authEmailService, 'enqueuePasswordResetEmail');

      await request(app)
        .post('/v1/auth/forgot-password')
        .send({ email: `  ${userOne.email.toUpperCase()}  ` })
        .expect(httpStatus.NO_CONTENT);

      expect(sendResetPasswordEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
    });

    test('should return 204 and send no email if the account does not exist', async () => {
      const sendResetPasswordEmailSpy = jest.spyOn(authEmailService, 'enqueuePasswordResetEmail');

      await request(app).post('/v1/auth/forgot-password').send({ email: userOne.email }).expect(httpStatus.NO_CONTENT);

      expect(sendResetPasswordEmailSpy).not.toHaveBeenCalled();
    });

    test('should send verification instead of a reset link to an unverified address', async () => {
      await insertUsers([userOne]);
      const sendResetPasswordEmailSpy = jest.spyOn(authEmailService, 'enqueuePasswordResetEmail').mockResolvedValue();
      const sendVerificationEmailSpy = jest.spyOn(authEmailService, 'enqueueVerificationEmail').mockResolvedValue();

      await request(app).post('/v1/auth/forgot-password').send({ email: userOne.email }).expect(httpStatus.NO_CONTENT);

      expect(sendResetPasswordEmailSpy).not.toHaveBeenCalled();
      expect(sendVerificationEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.RESET_PASSWORD })).toBe(0);
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.VERIFY_EMAIL })).toBe(1);
    });
  });

  describe('POST /v1/auth/restore-account', () => {
    test('should return 400 if the email is invalid or exceeds 254 characters', async () => {
      await request(app).post('/v1/auth/restore-account').send({ email: 'invalidEmail' }).expect(httpStatus.BAD_REQUEST);

      await request(app)
        .post('/v1/auth/restore-account')
        .send({ email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'b'.repeat(63)}.${'b'.repeat(63)}.com` })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should trim and lowercase the email before looking up a deleted account', async () => {
      await insertUsers([userOne]);
      await User.updateOne({ _id: userOne._id }, { $set: { deletedAt: new Date(), active: false } });
      const sendAccountRestoreEmailSpy = jest.spyOn(authEmailService, 'enqueueAccountRestoreEmail').mockResolvedValue();

      await request(app)
        .post('/v1/auth/restore-account')
        .send({ email: `  ${userOne.email.toUpperCase()}  ` })
        .expect(httpStatus.NO_CONTENT);

      expect(sendAccountRestoreEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
    });
  });

  describe('POST /v1/auth/reset-password', () => {
    test('should reject a reset token issued before the verified email change completed', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
      const resetPasswordToken = tokenService.generateToken(userOne._id, expires, tokenTypes.RESET_PASSWORD);
      await tokenService.saveToken(resetPasswordToken, userOne._id, expires, tokenTypes.RESET_PASSWORD);
      const sendChange = jest.spyOn(authEmailService, 'enqueueEmailChangeVerificationEmail').mockResolvedValue();
      jest.spyOn(authEmailService, 'enqueueEmailChangeNoticeEmail').mockResolvedValue();

      const user = await User.findById(userOne._id);
      await emailChangeService.requestSelfServiceEmailChange({
        user,
        newEmail: 'changed-reset@example.com',
        currentPassword: userOne.password,
      });
      await emailChangeService.confirmEmailChange(sendChange.mock.calls[0][0].token);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: 'password2' })
        .expect(httpStatus.UNAUTHORIZED);

      const dbUser = await User.findById(userOne._id);
      expect(dbUser.email).toBe('changed-reset@example.com');
      expect(await bcrypt.compare('password1', dbUser.password)).toBe(true);
    });

    test('should return 204, reset the password, and revoke refresh tokens', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
      const resetPasswordToken = tokenService.generateToken(userOne._id, expires, tokenTypes.RESET_PASSWORD);
      await tokenService.saveToken(resetPasswordToken, userOne._id, expires, tokenTypes.RESET_PASSWORD);

      const refreshTokenExpires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, refreshTokenExpires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, refreshTokenExpires, tokenTypes.REFRESH);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: 'password2' })
        .expect(httpStatus.NO_CONTENT);

      const dbUser = await User.findById(userOne._id);
      const isPasswordMatch = await bcrypt.compare('password2', dbUser.password);
      expect(isPasswordMatch).toBe(true);

      const dbResetPasswordTokenCount = await Token.countDocuments({ user: userOne._id, type: tokenTypes.RESET_PASSWORD });
      expect(dbResetPasswordTokenCount).toBe(0);

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
      await request(app)
        .get('/v1/users/me')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should accept the reset token in the request body', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
      const resetPasswordToken = tokenService.generateToken(userOne._id, expires, tokenTypes.RESET_PASSWORD);
      await tokenService.saveToken(resetPasswordToken, userOne._id, expires, tokenTypes.RESET_PASSWORD);

      await request(app)
        .post('/v1/auth/reset-password')
        .send({ token: resetPasswordToken, password: 'password2' })
        .expect(httpStatus.NO_CONTENT);

      const dbUser = await User.findById(userOne._id);
      expect(await bcrypt.compare('password2', dbUser.password)).toBe(true);
    });

    test('should return 400 if reset password token is missing', async () => {
      await insertUsers([userOne]);

      await request(app).post('/v1/auth/reset-password').send({ password: 'password2' }).expect(httpStatus.BAD_REQUEST);
    });

    test('should return 401 if reset password token is blacklisted', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
      const resetPasswordToken = tokenService.generateToken(userOne._id, expires, tokenTypes.RESET_PASSWORD);
      await tokenService.saveToken(resetPasswordToken, userOne._id, expires, tokenTypes.RESET_PASSWORD, true);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: 'password2' })
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 if reset password token is expired', async () => {
      await insertUsers([userOne]);
      const expires = moment().subtract(1, 'minutes');
      const resetPasswordToken = tokenService.generateToken(userOne._id, expires, tokenTypes.RESET_PASSWORD);
      await tokenService.saveToken(resetPasswordToken, userOne._id, expires, tokenTypes.RESET_PASSWORD);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: 'password2' })
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 if user is not found', async () => {
      const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
      const resetPasswordToken = tokenService.generateToken(userOne._id, expires, tokenTypes.RESET_PASSWORD);
      await tokenService.saveToken(resetPasswordToken, userOne._id, expires, tokenTypes.RESET_PASSWORD);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: 'password2' })
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 400 if password is missing or invalid', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.resetPasswordExpirationMinutes, 'minutes');
      const resetPasswordToken = tokenService.generateToken(userOne._id, expires, tokenTypes.RESET_PASSWORD);
      await tokenService.saveToken(resetPasswordToken, userOne._id, expires, tokenTypes.RESET_PASSWORD);

      await request(app).post('/v1/auth/reset-password').query({ token: resetPasswordToken }).expect(httpStatus.BAD_REQUEST);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: 'short1' })
        .expect(httpStatus.BAD_REQUEST);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: 'password' })
        .expect(httpStatus.BAD_REQUEST);

      await request(app)
        .post('/v1/auth/reset-password')
        .query({ token: resetPasswordToken })
        .send({ password: '11111111' })
        .expect(httpStatus.BAD_REQUEST);
    });
  });

  describe('POST /v1/auth/send-verification-email', () => {
    beforeEach(() => {
      jest.spyOn(emailService.transport, 'sendMail').mockResolvedValue();
    });

    test('should return 204 and send verification email to the user', async () => {
      await insertUsers([userOne]);
      const sendVerificationEmailSpy = jest.spyOn(authEmailService, 'enqueueVerificationEmail');

      await request(app)
        .post('/v1/auth/send-verification-email')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.NO_CONTENT);

      expect(sendVerificationEmailSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: userOne.email, token: expect.any(String) })
      );
      const verifyEmailToken = sendVerificationEmailSpy.mock.calls[0][0].token;
      const dbVerifyEmailToken = await Token.findOne({ token: verifyEmailToken, user: userOne._id });

      expect(dbVerifyEmailToken).toBeDefined();
    });

    test('should not send another verification email when the account is already verified', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      const sendVerificationEmailSpy = jest.spyOn(authEmailService, 'enqueueVerificationEmail');

      await request(app)
        .post('/v1/auth/send-verification-email')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.NO_CONTENT);

      expect(sendVerificationEmailSpy).not.toHaveBeenCalled();
    });

    test('should return 401 error if access token is missing', async () => {
      await insertUsers([userOne]);

      await request(app).post('/v1/auth/send-verification-email').send().expect(httpStatus.UNAUTHORIZED);
    });
  });

  describe('POST /v1/auth/verify-email', () => {
    test('should reject a verification token issued before the verified email change completed', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      const expires = moment().add(config.jwt.verifyEmailExpirationMinutes, 'minutes');
      const verifyEmailToken = tokenService.generateToken(userOne._id, expires, tokenTypes.VERIFY_EMAIL);
      await tokenService.saveToken(verifyEmailToken, userOne._id, expires, tokenTypes.VERIFY_EMAIL);
      const sendChange = jest.spyOn(authEmailService, 'enqueueEmailChangeVerificationEmail').mockResolvedValue();
      jest.spyOn(authEmailService, 'enqueueEmailChangeNoticeEmail').mockResolvedValue();

      const user = await User.findById(userOne._id);
      await emailChangeService.requestSelfServiceEmailChange({
        user,
        newEmail: 'changed-verify@example.com',
        currentPassword: userOne.password,
      });
      await emailChangeService.confirmEmailChange(sendChange.mock.calls[0][0].token);

      await request(app)
        .post('/v1/auth/verify-email')
        .query({ token: verifyEmailToken })
        .send()
        .expect(httpStatus.UNAUTHORIZED);

      const dbUser = await User.findById(userOne._id);
      expect(dbUser.email).toBe('changed-verify@example.com');
      expect(dbUser.isEmailVerified).toBe(true);
    });

    test('should return 204 and verify the email', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.verifyEmailExpirationMinutes, 'minutes');
      const verifyEmailToken = tokenService.generateToken(userOne._id, expires);
      await tokenService.saveToken(verifyEmailToken, userOne._id, expires, tokenTypes.VERIFY_EMAIL);

      await request(app)
        .post('/v1/auth/verify-email')
        .query({ token: verifyEmailToken })
        .send()
        .expect(httpStatus.NO_CONTENT);

      const dbUser = await User.findById(userOne._id);

      expect(dbUser.isEmailVerified).toBe(true);

      const dbVerifyEmailToken = await Token.countDocuments({
        user: userOne._id,
        type: tokenTypes.VERIFY_EMAIL,
      });
      expect(dbVerifyEmailToken).toBe(0);
    });

    test('should accept the verification token in the request body', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.verifyEmailExpirationMinutes, 'minutes');
      const verifyEmailToken = tokenService.generateToken(userOne._id, expires);
      await tokenService.saveToken(verifyEmailToken, userOne._id, expires, tokenTypes.VERIFY_EMAIL);

      await request(app).post('/v1/auth/verify-email').send({ token: verifyEmailToken }).expect(httpStatus.NO_CONTENT);

      expect((await User.findById(userOne._id)).isEmailVerified).toBe(true);
    });

    test('should return 400 if verify email token is missing', async () => {
      await insertUsers([userOne]);

      await request(app).post('/v1/auth/verify-email').send().expect(httpStatus.BAD_REQUEST);
    });

    test('should return 401 if verify email token is blacklisted', async () => {
      await insertUsers([userOne]);
      const expires = moment().add(config.jwt.verifyEmailExpirationMinutes, 'minutes');
      const verifyEmailToken = tokenService.generateToken(userOne._id, expires);
      await tokenService.saveToken(verifyEmailToken, userOne._id, expires, tokenTypes.VERIFY_EMAIL, true);

      await request(app)
        .post('/v1/auth/verify-email')
        .query({ token: verifyEmailToken })
        .send()
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 if verify email token is expired', async () => {
      await insertUsers([userOne]);
      const expires = moment().subtract(1, 'minutes');
      const verifyEmailToken = tokenService.generateToken(userOne._id, expires);
      await tokenService.saveToken(verifyEmailToken, userOne._id, expires, tokenTypes.VERIFY_EMAIL);

      await request(app)
        .post('/v1/auth/verify-email')
        .query({ token: verifyEmailToken })
        .send()
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 401 if user is not found', async () => {
      const expires = moment().add(config.jwt.verifyEmailExpirationMinutes, 'minutes');
      const verifyEmailToken = tokenService.generateToken(userOne._id, expires);
      await tokenService.saveToken(verifyEmailToken, userOne._id, expires, tokenTypes.VERIFY_EMAIL);

      await request(app)
        .post('/v1/auth/verify-email')
        .query({ token: verifyEmailToken })
        .send()
        .expect(httpStatus.UNAUTHORIZED);
    });
  });

  describe('PATCH /v1/auth/change-password', () => {
    const changePassword = (token, body) =>
      request(app).patch('/v1/auth/change-password').set('Authorization', `Bearer ${token}`).send(body);

    test('should change the password, revoke refresh tokens, and invalidate old access tokens', async () => {
      await insertUsers([userOne]);
      const refreshExpires = moment().add(config.jwt.refreshExpirationDays, 'days');
      const refreshToken = tokenService.generateToken(userOne._id, refreshExpires, tokenTypes.REFRESH);
      await tokenService.saveToken(refreshToken, userOne._id, refreshExpires, tokenTypes.REFRESH);

      await changePassword(userOneAccessToken, { currentPassword: 'password1', password: 'newPassword1' }).expect(
        httpStatus.OK
      );

      await request(app).post('/v1/auth/refresh-tokens').send({ refreshToken }).expect(httpStatus.UNAUTHORIZED);
      await request(app)
        .get('/v1/users/me')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.UNAUTHORIZED);

      await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: 'newPassword1' })
        .expect(httpStatus.OK);
      await request(app)
        .post('/v1/auth/login')
        .send({ email: userOne.email, password: 'password1' })
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 400 if the current password is wrong', async () => {
      await insertUsers([userOne]);

      await changePassword(userOneAccessToken, { currentPassword: 'wrongPassword1', password: 'newPassword1' }).expect(
        httpStatus.BAD_REQUEST
      );
    });

    test('should return 400 if the new password matches the current password', async () => {
      await insertUsers([userOne]);

      await changePassword(userOneAccessToken, { currentPassword: 'password1', password: 'password1' }).expect(
        httpStatus.BAD_REQUEST
      );
    });

    test('should return 400 if the new password is weak', async () => {
      await insertUsers([userOne]);

      await changePassword(userOneAccessToken, { currentPassword: 'password1', password: 'password' }).expect(
        httpStatus.BAD_REQUEST
      );
    });

    test('should return 400 if the body is missing', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch('/v1/auth/change-password')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send()
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 401 if the access token is missing', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch('/v1/auth/change-password')
        .send({ currentPassword: 'password1', password: 'newPassword1' })
        .expect(httpStatus.UNAUTHORIZED);
    });
  });
});

describe('Auth middleware', () => {
  test('should call next with no errors if access token is valid', async () => {
    await insertUsers([userOne]);
    const req = httpMocks.createRequest({ headers: { Authorization: `Bearer ${userOneAccessToken}` } });
    const next = jest.fn();

    await auth()(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith();
    expect(req.user._id).toEqual(userOne._id);
  });

  test('should call next with unauthorized error if access token is not found in header', async () => {
    await insertUsers([userOne]);
    const req = httpMocks.createRequest();
    const next = jest.fn();

    await auth()(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.UNAUTHORIZED, message: 'Please authenticate' })
    );
  });

  test('should call next with unauthorized error if access token is not a valid jwt token', async () => {
    await insertUsers([userOne]);
    const req = httpMocks.createRequest({ headers: { Authorization: 'Bearer randomToken' } });
    const next = jest.fn();

    await auth()(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.UNAUTHORIZED, message: 'Please authenticate' })
    );
  });

  test('should call next with unauthorized error if the token is not an access token', async () => {
    await insertUsers([userOne]);
    const expires = moment().add(config.jwt.accessExpirationMinutes, 'minutes');
    const refreshToken = tokenService.generateToken(userOne._id, expires, tokenTypes.REFRESH);
    const req = httpMocks.createRequest({ headers: { Authorization: `Bearer ${refreshToken}` } });
    const next = jest.fn();

    await auth()(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.UNAUTHORIZED, message: 'Please authenticate' })
    );
  });

  test('should call next with unauthorized error if access token is generated with an invalid secret', async () => {
    await insertUsers([userOne]);
    const expires = moment().add(config.jwt.accessExpirationMinutes, 'minutes');
    const accessToken = tokenService.generateToken(userOne._id, expires, tokenTypes.ACCESS, 'invalidSecret');
    const req = httpMocks.createRequest({ headers: { Authorization: `Bearer ${accessToken}` } });
    const next = jest.fn();

    await auth()(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.UNAUTHORIZED, message: 'Please authenticate' })
    );
  });

  test('should call next with unauthorized error if access token is expired', async () => {
    await insertUsers([userOne]);
    const expires = moment().subtract(1, 'minutes');
    const accessToken = tokenService.generateToken(userOne._id, expires, tokenTypes.ACCESS);
    const req = httpMocks.createRequest({ headers: { Authorization: `Bearer ${accessToken}` } });
    const next = jest.fn();

    await auth()(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.UNAUTHORIZED, message: 'Please authenticate' })
    );
  });

  test('should call next with unauthorized error if user is not found', async () => {
    const req = httpMocks.createRequest({ headers: { Authorization: `Bearer ${userOneAccessToken}` } });
    const next = jest.fn();

    await auth()(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.UNAUTHORIZED, message: 'Please authenticate' })
    );
  });

  test('should call next with forbidden error if user does not have required rights and userId is not in params', async () => {
    await insertUsers([userOne]);
    const req = httpMocks.createRequest({ headers: { Authorization: `Bearer ${userOneAccessToken}` } });
    const next = jest.fn();

    await auth('anyRight')(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: httpStatus.FORBIDDEN, message: 'Forbidden' }));
  });

  test('should call next with no errors if user does not have required rights but userId is in params', async () => {
    await insertUsers([userOne]);
    const req = httpMocks.createRequest({
      headers: { Authorization: `Bearer ${userOneAccessToken}` },
      params: { userId: userOne._id.toHexString() },
    });
    const next = jest.fn();

    await auth('anyRight')(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith();
  });

  test('should call next with no errors if user has required rights', async () => {
    await insertUsers([admin]);
    const req = httpMocks.createRequest({
      headers: { Authorization: `Bearer ${adminAccessToken}` },
      params: { userId: userOne._id.toHexString() },
    });
    const next = jest.fn();

    await auth(...roleRights.get('admin'))(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith();
  });
});
