const request = require('supertest');
const faker = require('faker');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { User, Profile, Token } = require('../../src/models');
const { tokenTypes } = require('../../src/config/tokens');
const { userOne, userTwo, admin, insertUsers, generateUsername } = require('../fixtures/user.fixture');
const { userOneAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const publicUser = (user) => ({
  id: user._id.toHexString(),
  username: user.username,
  email: user.email,
  role: user.role,
  isEmailVerified: user.isEmailVerified,
  pendingEmail: user.pendingEmail || null,
  pendingEmailRequestedAt: user.pendingEmailRequestedAt || null,
  pendingEmailExpiresAt: user.pendingEmailExpiresAt || null,
});

describe('User routes', () => {
  describe('POST /v1/users', () => {
    let newUser;

    beforeEach(() => {
      newUser = {
        username: generateUsername(),
        email: faker.internet.email().toLowerCase(),
        password: 'password1',
        role: 'user',
      };
    });

    test('should return 201 and successfully create a new user if data is ok', async () => {
      await insertUsers([admin]);

      const res = await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send(newUser)
        .expect(httpStatus.CREATED);

      expect(res.body.status).toBe('success');
      expect(res.body.user).not.toHaveProperty('password');
      expect(res.body.user).toMatchObject({
        id: expect.any(String),
        username: newUser.username,
        email: newUser.email,
        role: newUser.role,
        isEmailVerified: false,
      });

      const dbUser = await User.findById(res.body.user.id);
      expect(dbUser).toBeDefined();
      expect(dbUser.password).not.toBe(newUser.password);
      expect(dbUser).toMatchObject({
        username: newUser.username,
        email: newUser.email,
        role: newUser.role,
        isEmailVerified: false,
      });
    });

    test('should be able to create an admin as well', async () => {
      await insertUsers([admin]);
      newUser.role = 'admin';

      const res = await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send(newUser)
        .expect(httpStatus.CREATED);

      expect(res.body.user.role).toBe('admin');
    });

    test('should allow an admin to create a guide', async () => {
      await insertUsers([admin]);

      const res = await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...newUser, role: 'guide' })
        .expect(httpStatus.CREATED);

      expect(res.body.user.role).toBe('guide');
    });

    test('should return 401 if access token is missing', async () => {
      await request(app).post('/v1/users').send(newUser).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 403 if logged in user is not an admin', async () => {
      await insertUsers([userOne]);

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send(newUser)
        .expect(httpStatus.FORBIDDEN);
    });

    test('should return 400 if email is invalid', async () => {
      await insertUsers([admin]);
      newUser.email = 'invalidEmail';

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send(newUser)
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the email exceeds 254 characters', async () => {
      await insertUsers([admin]);
      newUser.email = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'b'.repeat(63)}.${'b'.repeat(63)}.com`;
      expect(newUser.email.length).toBeGreaterThan(254);

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send(newUser)
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the username is shorter than 3 or longer than 30 characters', async () => {
      await insertUsers([admin]);

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...newUser, username: 'ab' })
        .expect(httpStatus.BAD_REQUEST);

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...newUser, username: 'a'.repeat(31) })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should trim the username and lowercase the email before creating a user', async () => {
      await insertUsers([admin]);
      const { email } = newUser;

      const res = await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...newUser, username: `  ${newUser.username}  `, email: `  ${email.toUpperCase()}  ` })
        .expect(httpStatus.CREATED);

      expect(res.body.user).toMatchObject({ username: newUser.username, email });
    });

    test('should return 409 with EMAIL_TAKEN if email is already used', async () => {
      await insertUsers([admin, userOne]);
      newUser.email = userOne.email;

      const res = await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send(newUser)
        .expect(httpStatus.CONFLICT);

      expect(res.body).toMatchObject({ code: httpStatus.CONFLICT, errorCode: 'EMAIL_TAKEN' });
    });

    test('should return 400 if password is invalid', async () => {
      await insertUsers([admin]);

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...newUser, password: 'password' })
        .expect(httpStatus.BAD_REQUEST);

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...newUser, password: '11111111' })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the role is invalid', async () => {
      await insertUsers([admin]);

      await request(app)
        .post('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...newUser, role: 'invalid' })
        .expect(httpStatus.BAD_REQUEST);
    });
  });

  describe('GET /v1/users', () => {
    test('should return 200 and apply the default query options', async () => {
      await insertUsers([userOne, userTwo, admin]);

      const res = await request(app)
        .get('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);

      expect(res.body.status).toBe('success');
      expect(res.body.users).toEqual({
        results: expect.any(Array),
        page: 1,
        limit: 10,
        totalPages: 1,
        totalResults: 3,
      });
      expect(res.body.users.results).toHaveLength(3);
    });

    test('should reject a limit above 100', async () => {
      await insertUsers([admin]);

      await request(app)
        .get('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .query({ limit: 101 })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 401 if access token is missing', async () => {
      await insertUsers([userOne, userTwo, admin]);

      await request(app).get('/v1/users').expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 403 if a non-admin is trying to access all users', async () => {
      await insertUsers([userOne, userTwo, admin]);

      await request(app).get('/v1/users').set('Authorization', `Bearer ${userOneAccessToken}`).expect(httpStatus.FORBIDDEN);
    });

    test('should apply the username filter', async () => {
      await insertUsers([userOne, userTwo, admin]);

      const res = await request(app)
        .get('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .query({ username: userOne.username })
        .expect(httpStatus.OK);

      expect(res.body.users.totalResults).toBe(1);
      expect(res.body.users.results).toHaveLength(1);
      expect(res.body.users.results[0].id).toBe(userOne._id.toHexString());
    });

    test('should apply the role filter', async () => {
      await insertUsers([userOne, userTwo, admin]);

      const res = await request(app)
        .get('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .query({ role: 'user' })
        .expect(httpStatus.OK);

      expect(res.body.users.totalResults).toBe(2);
      expect(res.body.users.results).toHaveLength(2);
    });

    test('should sort by username ascending', async () => {
      await insertUsers([userOne, userTwo, admin]);

      const res = await request(app)
        .get('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .query({ sortBy: 'username:asc' })
        .expect(httpStatus.OK);

      const expected = [userOne, userTwo, admin]
        .slice()
        .sort((a, b) => a.username.localeCompare(b.username))
        .map((user) => user._id.toHexString());

      expect(res.body.users.results.map((user) => user.id)).toEqual(expected);
    });

    test('should limit and paginate the returned array', async () => {
      await insertUsers([userOne, userTwo, admin]);

      const firstPage = await request(app)
        .get('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .query({ sortBy: 'username:asc', page: 1, limit: 2 })
        .expect(httpStatus.OK);

      expect(firstPage.body.users).toMatchObject({
        page: 1,
        limit: 2,
        totalPages: 2,
        totalResults: 3,
      });
      expect(firstPage.body.users.results).toHaveLength(2);

      const secondPage = await request(app)
        .get('/v1/users')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .query({ sortBy: 'username:asc', page: 2, limit: 2 })
        .expect(httpStatus.OK);

      expect(secondPage.body.users).toMatchObject({
        page: 2,
        limit: 2,
        totalPages: 2,
        totalResults: 3,
      });
      expect(secondPage.body.users.results).toHaveLength(1);
    });
  });

  describe('GET /v1/users/:userId', () => {
    test('should return 200 and the caller user object', async () => {
      await insertUsers([userOne]);

      const res = await request(app)
        .get(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.OK);

      expect(res.body).toEqual({ status: 'success', user: publicUser(userOne) });
      expect(res.body.user).not.toHaveProperty('password');
    });

    test('should return 200 and the target user when the caller is an admin', async () => {
      await insertUsers([userOne, admin]);

      const res = await request(app)
        .get(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);

      expect(res.body.user).toEqual(publicUser(userOne));
    });

    test('should return 401 if access token is missing', async () => {
      await insertUsers([userOne]);

      await request(app).get(`/v1/users/${userOne._id}`).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 403 if a user is trying to get another user', async () => {
      await insertUsers([userOne, userTwo]);

      await request(app)
        .get(`/v1/users/${userTwo._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.FORBIDDEN);
    });

    test('should return 400 if userId is not a valid mongo id', async () => {
      await insertUsers([admin]);

      await request(app)
        .get('/v1/users/invalidId')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 404 if the user is not found', async () => {
      await insertUsers([admin]);

      await request(app)
        .get(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.NOT_FOUND);
    });
  });

  describe('GET /v1/users/me', () => {
    test('should return the authenticated user', async () => {
      await insertUsers([userOne]);

      const res = await request(app)
        .get('/v1/users/me')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.OK);

      expect(res.body.user).toEqual(publicUser(userOne));
    });
  });

  describe('PATCH /v1/users/:userId', () => {
    test('should return 200 and update the caller username', async () => {
      await insertUsers([userOne]);
      const updateBody = { username: generateUsername() };

      const res = await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send(updateBody)
        .expect(httpStatus.OK);

      expect(res.body).not.toHaveProperty('password');
      expect(res.body).toMatchObject({
        id: userOne._id.toHexString(),
        username: updateBody.username,
        email: userOne.email,
        role: 'user',
        isEmailVerified: false,
      });

      const dbUser = await User.findById(userOne._id);
      expect(dbUser).toMatchObject({ username: updateBody.username, email: userOne.email });
    });

    test('should reject legacy email changes and leave canonical email, verification, and tokens unchanged', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      const expires = new Date(Date.now() + 60 * 60 * 1000);
      await Token.create([
        { token: 'verify-email-token', user: userOne._id, type: tokenTypes.VERIFY_EMAIL, expires },
        { token: 'reset-password-token', user: userOne._id, type: tokenTypes.RESET_PASSWORD, expires },
        { token: 'refresh-token', user: userOne._id, type: tokenTypes.REFRESH, expires },
      ]);

      const res = await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ email: 'New.Address@Example.com' })
        .expect(httpStatus.BAD_REQUEST);

      expect(res.body.errorCode).toBe('EMAIL_CHANGE_REQUIRES_VERIFICATION');
      const dbUser = await User.findById(userOne._id);
      expect(dbUser.email).toBe(userOne.email);
      expect(dbUser.isEmailVerified).toBe(true);
      expect(dbUser.pendingEmail).toBeNull();
      expect(
        await Token.countDocuments({
          user: userOne._id,
          type: { $in: [tokenTypes.VERIFY_EMAIL, tokenTypes.RESET_PASSWORD] },
        })
      ).toBe(2);
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.REFRESH })).toBe(1);
    });

    test('should keep verification when the email only differs in case', async () => {
      await insertUsers([{ ...userOne, isEmailVerified: true }]);
      const expires = new Date(Date.now() + 60 * 60 * 1000);
      await Token.create({
        token: 'verify-email-token',
        user: userOne._id,
        type: tokenTypes.VERIFY_EMAIL,
        expires,
      });

      const res = await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ email: userOne.email.toUpperCase() })
        .expect(httpStatus.OK);

      expect(res.body).toMatchObject({ email: userOne.email, isEmailVerified: true });
      expect((await User.findById(userOne._id)).isEmailVerified).toBe(true);
      expect(await Token.countDocuments({ user: userOne._id, type: tokenTypes.VERIFY_EMAIL })).toBe(1);
    });

    test('should return 400 when trying to update the password through this route', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ password: 'newPassword1' })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the username is shorter than 3 or longer than 30 characters', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ username: 'ab' })
        .expect(httpStatus.BAD_REQUEST);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ username: 'a'.repeat(31) })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if the email exceeds 254 characters', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ email: `${'a'.repeat(64)}@${'b'.repeat(63)}.${'b'.repeat(63)}.${'b'.repeat(63)}.com` })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should trim the username and accept a case-only same-email no-op', async () => {
      await insertUsers([userOne]);
      const username = generateUsername();

      const res = await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ username: `  ${username}  `, email: `  ${userOne.email.toUpperCase()}  ` })
        .expect(httpStatus.OK);

      expect(res.body).toMatchObject({ username, email: userOne.email });
    });

    test('should return 401 if access token is missing', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .send({ username: generateUsername() })
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 403 if a user updates another user', async () => {
      await insertUsers([userOne, userTwo]);

      await request(app)
        .patch(`/v1/users/${userTwo._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ username: generateUsername() })
        .expect(httpStatus.FORBIDDEN);
    });

    test('should allow an admin to update another user', async () => {
      await insertUsers([userOne, admin]);
      const username = generateUsername();

      const res = await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ username })
        .expect(httpStatus.OK);

      expect(res.body.username).toBe(username);
    });

    test('should return 404 if the target user is not found', async () => {
      await insertUsers([admin]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ username: generateUsername() })
        .expect(httpStatus.NOT_FOUND);
    });

    test('should return 400 if userId is not a valid mongo id', async () => {
      await insertUsers([admin]);

      await request(app)
        .patch('/v1/users/invalidId')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ username: generateUsername() })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 if email is invalid', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ email: 'invalidEmail' })
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should route a taken email through the verified email-change flow instead of patching it', async () => {
      await insertUsers([userOne, userTwo]);

      const res = await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ email: userTwo.email })
        .expect(httpStatus.BAD_REQUEST);

      expect(res.body.errorCode).toBe('EMAIL_CHANGE_REQUIRES_VERIFICATION');
    });

    test('should allow a user to keep their own email', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ email: userOne.email })
        .expect(httpStatus.OK);
    });

    test('should return 400 if password length is less than 8 characters', async () => {
      await insertUsers([userOne]);

      await request(app)
        .patch(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ password: 'passwo1' })
        .expect(httpStatus.BAD_REQUEST);
    });
  });

  describe('DELETE /v1/users/:userId', () => {
    test('should return 204 and delete the caller', async () => {
      await insertUsers([userOne]);

      await request(app)
        .delete(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.NO_CONTENT);

      expect(await User.findById(userOne._id)).toBeNull();
    });

    test('should return 401 if access token is missing', async () => {
      await insertUsers([userOne]);

      await request(app).delete(`/v1/users/${userOne._id}`).expect(httpStatus.UNAUTHORIZED);
    });

    test('should return 403 if a user tries to delete another user', async () => {
      await insertUsers([userOne, userTwo]);

      await request(app)
        .delete(`/v1/users/${userTwo._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.FORBIDDEN);
    });

    test('should delete the target user and their profile, not the admin profile', async () => {
      await insertUsers([userOne, admin]);
      const userProfile = await Profile.create({ user: userOne._id });
      const adminProfile = await Profile.create({ user: admin._id });
      await User.findByIdAndUpdate(userOne._id, { profile: userProfile._id });
      await User.findByIdAndUpdate(admin._id, { profile: adminProfile._id });

      await request(app)
        .delete(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.NO_CONTENT);

      expect(await User.findById(userOne._id)).toBeNull();
      expect(await Profile.findById(userProfile._id)).toBeNull();
      expect(await User.findById(admin._id)).not.toBeNull();
      expect(await Profile.findById(adminProfile._id)).not.toBeNull();
    });

    test('should return 400 if userId is not a valid mongo id', async () => {
      await insertUsers([admin]);

      await request(app)
        .delete('/v1/users/invalidId')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 404 if the user is already gone', async () => {
      await insertUsers([admin]);

      await request(app)
        .delete(`/v1/users/${userOne._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.NOT_FOUND);
    });
  });
});
