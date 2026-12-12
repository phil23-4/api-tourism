const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { User, Profile } = require('../../src/models');
const uploadService = require('../../src/services/upload.service');
const { userOne, userTwo, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
  'base64'
);

const createProfile = (token, body) => request(app).post('/v1/profiles').set('Authorization', `Bearer ${token}`).send(body);

describe('Profile routes', () => {
  describe('POST /v1/profiles', () => {
    test('should create the profile for the caller and ignore a body user id', async () => {
      await insertUsers([userOne, userTwo]);

      const res = await createProfile(userOneAccessToken, {
        user: userTwo._id.toHexString(),
        personal_info: { firstName: 'Tendai' },
      }).expect(httpStatus.CREATED);

      expect(res.body.newProfile.user).toBe(userOne._id.toHexString());
      expect(res.body.newProfile.personal_info.firstName).toBe('Tendai');
      expect(res.body.newProfile).not.toHaveProperty('profile_status');

      const rawUserOne = await User.collection.findOne({ _id: userOne._id });
      expect(rawUserOne.profile.toString()).toBe(res.body.newProfile.id);
      expect(await Profile.findOne({ user: userTwo._id })).toBeNull();
    });

    test('should parse JSON multipart fields before validation', async () => {
      await insertUsers([userOne]);

      const res = await request(app)
        .post('/v1/profiles')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .field('personal_info', JSON.stringify({ firstName: 'Rudo', lastName: 'Moyo' }))
        .field('emergency_contacts', JSON.stringify([{ name: 'Tariro', relationship: 'Sister', phone: '0770000000' }]))
        .expect(httpStatus.CREATED);

      expect(res.body.newProfile.personal_info).toMatchObject({ firstName: 'Rudo', lastName: 'Moyo' });
      expect(res.body.newProfile.emergency_contacts).toHaveLength(1);
      expect(res.body.newProfile.emergency_contacts[0].name).toBe('Tariro');
    });

    test('should upload a profile photo with the user-photo transformation', async () => {
      await insertUsers([userOne]);
      const upload = jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue({
        path: 'https://res.cloudinary.com/demo/image/upload/tourism/users/photo.png',
        url: 'https://res.cloudinary.com/demo/image/upload/tourism/users/photo.png',
        filename: 'tourism/users/photo',
        publicId: 'tourism/users/photo',
      });

      const res = await request(app)
        .post('/v1/profiles')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .attach('photo', png, 'photo.png')
        .expect(httpStatus.CREATED);

      expect(res.body.newProfile.photo.publicId).toBe('tourism/users/photo');
      expect(upload).toHaveBeenCalledWith(
        expect.objectContaining({ fieldname: 'photo' }),
        expect.objectContaining({
          folder: 'tourism/users',
          transformation: uploadService.TRANSFORMATIONS.userPhoto,
        })
      );
    });

    test('should return 401 without an access token', async () => {
      await request(app)
        .post('/v1/profiles')
        .send({ personal_info: { firstName: 'A' } })
        .expect(httpStatus.UNAUTHORIZED);
    });

    test('should reject invalid nested data', async () => {
      await insertUsers([userOne]);

      await createProfile(userOneAccessToken, { personal_info: { age: -1 } }).expect(httpStatus.BAD_REQUEST);
    });
  });

  describe('GET/PATCH/DELETE /v1/users/:profileId/profile', () => {
    let profile;

    beforeEach(async () => {
      await insertUsers([userOne, userTwo]);
      const res = await createProfile(userOneAccessToken, { personal_info: { firstName: 'Tendai' } }).expect(
        httpStatus.CREATED
      );
      profile = res.body.newProfile;
    });

    test('should allow the owner to read the profile', async () => {
      const res = await request(app)
        .get(`/v1/users/${profile.id}/profile`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.OK);

      expect(res.body.data.id).toBe(profile.id);
    });

    test('should forbid another user from reading the profile', async () => {
      await request(app)
        .get(`/v1/users/${profile.id}/profile`)
        .set('Authorization', `Bearer ${userTwoAccessToken}`)
        .expect(httpStatus.FORBIDDEN);
    });

    test('should update the profile and ignore attempts to change ownership', async () => {
      const res = await request(app)
        .patch(`/v1/users/${profile.id}/profile`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ personal_info: { firstName: 'Updated' }, user: userTwo._id.toHexString() })
        .expect(httpStatus.OK);

      expect(res.body.data.personal_info.firstName).toBe('Updated');
      expect(res.body.data.user).toBe(userOne._id.toHexString());
    });

    test('should forbid another user from updating the profile', async () => {
      await request(app)
        .patch(`/v1/users/${profile.id}/profile`)
        .set('Authorization', `Bearer ${userTwoAccessToken}`)
        .send({ personal_info: { firstName: 'Stolen' } })
        .expect(httpStatus.FORBIDDEN);
    });

    test('should forbid another user from deleting the profile', async () => {
      await request(app)
        .delete(`/v1/users/${profile.id}/profile`)
        .set('Authorization', `Bearer ${userTwoAccessToken}`)
        .expect(httpStatus.FORBIDDEN);

      expect(await Profile.findById(profile.id)).not.toBeNull();
    });

    test('should delete the profile and clear the user link', async () => {
      await request(app)
        .delete(`/v1/users/${profile.id}/profile`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.NO_CONTENT);

      expect(await Profile.findById(profile.id)).toBeNull();
      const rawUser = await User.collection.findOne({ _id: userOne._id });
      expect(rawUser.profile).toBeUndefined();
    });
  });
});

describe('GET/PATCH /v1/profiles and /v1/profiles/me', () => {
  let profile;

  beforeEach(async () => {
    await insertUsers([userOne]);
    const res = await createProfile(userOneAccessToken, { personal_info: { firstName: 'Tendai' } }).expect(
      httpStatus.CREATED
    );
    profile = res.body.newProfile;
  });

  test('should read the caller profile from the collection root', async () => {
    const res = await request(app)
      .get('/v1/profiles')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.data.id).toBe(profile.id);
  });

  test('should read the caller profile from /me', async () => {
    const res = await request(app)
      .get('/v1/profiles/me')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.data.id).toBe(profile.id);
  });

  test('should update the caller profile from the collection root', async () => {
    const res = await request(app)
      .patch('/v1/profiles')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ personal_info: { firstName: 'Root update' } })
      .expect(httpStatus.OK);

    expect(res.body.data.personal_info.firstName).toBe('Root update');
  });

  test('should update the caller profile from /me', async () => {
    const res = await request(app)
      .patch('/v1/profiles/me')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ personal_info: { firstName: 'Me update' } })
      .expect(httpStatus.OK);

    expect(res.body.data.personal_info.firstName).toBe('Me update');
  });

  test('should return a coded 404 when the caller has no profile', async () => {
    await insertUsers([userTwo]);
    const res = await request(app)
      .get('/v1/profiles')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);

    expect(res.body).toMatchObject({ code: httpStatus.NOT_FOUND, errorCode: 'PROFILE_NOT_FOUND' });
  });
});
