const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Tour, AuditEvent } = require('../../src/models');
const { insertUsers, userOne, userTwo, admin } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const completeProfile = (overrides = {}) => ({
  profileType: 'guide',
  displayName: 'Tendai Guide',
  bio: 'Licensed safari guide',
  licence: {
    number: 'GUIDE-001',
    authority: 'Zimbabwe Tourism Authority',
    issuedAt: '2025-01-01',
    expiresAt: '2028-12-31',
  },
  languages: ['English', 'Shona'],
  specialties: ['Safari', 'Wildlife'],
  availability: { status: 'available', notes: 'Available for day trips' },
  ...overrides,
});

const authAs = (token) => ({ Authorization: `Bearer ${token}` });

describe('Guide profile and verification self-service', () => {
  test('requires authentication, creates a profile, updates it and validates availability', async () => {
    await insertUsers([userOne]);
    const auth = authAs(userOneAccessToken);

    await request(app).get('/v1/guides/me').expect(httpStatus.UNAUTHORIZED);
    const missing = await request(app).get('/v1/guides/me').set(auth).expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('GUIDE_PROFILE_NOT_FOUND');

    const created = await request(app).put('/v1/guides/me').set(auth).send(completeProfile()).expect(httpStatus.CREATED);
    expect(created.body.guide).toMatchObject({
      userId: userOne._id.toHexString(),
      profileType: 'guide',
      displayName: 'Tendai Guide',
      languages: ['English', 'Shona'],
      specialties: ['Safari', 'Wildlife'],
      verification: { status: 'unsubmitted', reason: null },
    });
    const profileId = created.body.guide.id;

    const fetched = await request(app).get('/v1/guides/me').set(auth).expect(httpStatus.OK);
    expect(fetched.body.guide.id).toBe(profileId);

    const invalidAvailability = await request(app)
      .put('/v1/guides/me')
      .set(auth)
      .send({
        availability: {
          status: 'available',
          availableFrom: '2026-06-10',
          availableUntil: '2026-06-01',
        },
      })
      .expect(httpStatus.BAD_REQUEST);
    expect(invalidAvailability.body.errorCode).toBe('GUIDE_AVAILABILITY_INVALID');

    const updated = await request(app)
      .put('/v1/guides/me')
      .set(auth)
      .send({ bio: 'Updated bio', languages: ['English', 'English', 'Ndebele'] })
      .expect(httpStatus.OK);
    expect(updated.body.guide.bio).toBe('Updated bio');
    expect(updated.body.guide.languages).toEqual(['English', 'Ndebele']);
  });

  test('blocks incomplete and expired submissions, then accepts a valid submission idempotently', async () => {
    await insertUsers([userTwo]);
    const auth = authAs(userTwoAccessToken);

    const created = await request(app)
      .put('/v1/guides/me')
      .set(auth)
      .send({ profileType: 'operator', displayName: 'Operator Two', languages: ['English'] })
      .expect(httpStatus.CREATED);
    const profileId = created.body.guide.id;

    const incomplete = await request(app).post('/v1/guides/me/verification').set(auth).expect(httpStatus.BAD_REQUEST);
    expect(incomplete.body.errorCode).toBe('GUIDE_PROFILE_INCOMPLETE');
    expect(incomplete.body.message).toContain('licence.number');

    await request(app)
      .put('/v1/guides/me')
      .set(auth)
      .send({
        licence: { number: 'OLD-001', authority: 'Authority', expiresAt: '2020-01-01' },
        specialties: ['Transport'],
      })
      .expect(httpStatus.OK);
    const expired = await request(app).post('/v1/guides/me/verification').set(auth).expect(httpStatus.BAD_REQUEST);
    expect(expired.body.errorCode).toBe('GUIDE_LICENCE_EXPIRED');

    await request(app)
      .put('/v1/guides/me')
      .set(auth)
      .send({ licence: { expiresAt: '2029-01-01' } })
      .expect(httpStatus.OK);
    const submitted = await request(app).post('/v1/guides/me/verification').set(auth).expect(httpStatus.OK);
    expect(submitted.body.guide.id).toBe(profileId);
    expect(submitted.body.guide.verification.status).toBe('pending');

    const repeated = await request(app).post('/v1/guides/me/verification').set(auth).expect(httpStatus.OK);
    expect(repeated.body.guide.verification.status).toBe('pending');
  });
});

describe('Guide verification review and public directory', () => {
  test('lists pending profiles, verifies, derives ratings, resets on licence change and suspends', async () => {
    await insertUsers([admin, userOne, userTwo]);
    const guideAuth = authAs(userOneAccessToken);
    const adminAuth = authAs(adminAccessToken);

    const created = await request(app)
      .put('/v1/guides/me')
      .set(guideAuth)
      .send(completeProfile())
      .expect(httpStatus.CREATED);
    const profileId = created.body.guide.id;

    await request(app).post('/v1/guides/me/verification').set(guideAuth).expect(httpStatus.OK);

    const before = await request(app).get('/v1/guides').expect(httpStatus.OK);
    expect(before.body.guides.totalResults).toBe(0);
    const hidden = await request(app).get(`/v1/guides/${profileId}`).expect(httpStatus.NOT_FOUND);
    expect(hidden.body.errorCode).toBe('GUIDE_NOT_FOUND');

    const forbidden = await request(app)
      .get('/v1/admin/guides')
      .set(authAs(userTwoAccessToken))
      .expect(httpStatus.FORBIDDEN);
    expect(forbidden.body.errorCode).toBe('FORBIDDEN');

    const pendingList = await request(app)
      .get('/v1/admin/guides')
      .query({ status: 'pending', type: 'guide' })
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(pendingList.body.guides.totalResults).toBe(1);
    expect(pendingList.body.guides.results[0].user).toMatchObject({ id: userOne._id.toHexString() });

    const verified = await request(app).post(`/v1/admin/guides/${profileId}/verify`).set(adminAuth).expect(httpStatus.OK);
    expect(verified.body.guide.verification.status).toBe('verified');

    await Tour.create({
      name: 'Guide Rating Test Tour',
      duration: 2,
      maxGroupSize: 5,
      difficulty: 'easy',
      price: 120,
      description: 'A tour used to derive guide ratings',
      guides: [userOne._id],
      ratingsAverage: 4.5,
      ratingsQuantity: 2,
    });

    const directory = await request(app)
      .get('/v1/guides')
      .query({ language: 'english', specialty: 'safari', availability: 'available', type: 'guide' })
      .expect(httpStatus.OK);
    expect(directory.body.guides.totalResults).toBe(1);
    expect(directory.body.guides.results[0]).toMatchObject({
      id: profileId,
      verification: { status: 'verified' },
      ratings: { average: 4.5, quantity: 2, toursCount: 1 },
      user: { id: userOne._id.toHexString(), username: userOne.username },
    });
    expect(directory.body.guides.results[0]).not.toHaveProperty('verification.reason');

    const wrongLanguage = await request(app).get('/v1/guides').query({ language: 'French' }).expect(httpStatus.OK);
    expect(wrongLanguage.body.guides.totalResults).toBe(0);

    const detail = await request(app).get(`/v1/guides/${profileId}`).expect(httpStatus.OK);
    expect(detail.body.guide.ratings).toMatchObject({ average: 4.5, quantity: 2, toursCount: 1 });

    const licenceUpdate = await request(app)
      .put('/v1/guides/me')
      .set(guideAuth)
      .send({ licence: { number: 'GUIDE-002' } })
      .expect(httpStatus.OK);
    expect(licenceUpdate.body.guide.verification.status).toBe('unsubmitted');
    await request(app).get(`/v1/guides/${profileId}`).expect(httpStatus.NOT_FOUND);

    await request(app).post('/v1/guides/me/verification').set(guideAuth).expect(httpStatus.OK);
    await request(app).post(`/v1/admin/guides/${profileId}/verify`).set(adminAuth).expect(httpStatus.OK);
    await request(app).get(`/v1/guides/${profileId}`).expect(httpStatus.OK);

    const missingReason = await request(app)
      .post(`/v1/admin/guides/${profileId}/suspend`)
      .set(adminAuth)
      .send({})
      .expect(httpStatus.BAD_REQUEST);
    expect(missingReason.body.errorCode).toBe('VALIDATION_ERROR');

    const suspended = await request(app)
      .post(`/v1/admin/guides/${profileId}/suspend`)
      .set(adminAuth)
      .send({ reason: 'Licence under review' })
      .expect(httpStatus.OK);
    expect(suspended.body.guide.verification).toMatchObject({
      status: 'suspended',
      reason: 'Licence under review',
    });
    await request(app).get(`/v1/guides/${profileId}`).expect(httpStatus.NOT_FOUND);

    const conflict = await request(app)
      .post(`/v1/admin/guides/${profileId}/suspend`)
      .set(adminAuth)
      .send({ reason: 'Again' })
      .expect(httpStatus.CONFLICT);
    expect(conflict.body.errorCode).toBe('GUIDE_INVALID_STATUS');

    const events = await AuditEvent.find({ resourceType: 'guide_profile', resourceId: profileId }).lean();
    const actions = events.map((event) => event.action);
    expect(actions).toContain('guide_profile.updated');
    expect(actions).toContain('guide_profile.submitted');
    expect(actions).toContain('guide_profile.verified');
    expect(actions).toContain('guide_profile.verification_reset');
    expect(actions).toContain('guide_profile.suspended');

    const unknown = await request(app)
      .post('/v1/admin/guides/64b7f9f9f9f9f9f9f9f9f9f9/verify')
      .set(adminAuth)
      .expect(httpStatus.NOT_FOUND);
    expect(unknown.body.errorCode).toBe('GUIDE_PROFILE_NOT_FOUND');
  });

  test('supports rejection, resubmission and approval idempotency guards', async () => {
    await insertUsers([admin, userTwo]);
    const guideAuth = authAs(userTwoAccessToken);
    const adminAuth = authAs(adminAccessToken);

    const created = await request(app)
      .put('/v1/guides/me')
      .set(guideAuth)
      .send(completeProfile({ profileType: 'operator', displayName: 'Operator Two' }))
      .expect(httpStatus.CREATED);
    const profileId = created.body.guide.id;
    await request(app).post('/v1/guides/me/verification').set(guideAuth).expect(httpStatus.OK);

    const rejected = await request(app)
      .post(`/v1/admin/guides/${profileId}/reject`)
      .set(adminAuth)
      .send({ reason: 'Licence document unclear' })
      .expect(httpStatus.OK);
    expect(rejected.body.guide.verification).toMatchObject({
      status: 'rejected',
      reason: 'Licence document unclear',
    });
    await request(app).get(`/v1/guides/${profileId}`).expect(httpStatus.NOT_FOUND);

    const resubmitted = await request(app).post('/v1/guides/me/verification').set(guideAuth).expect(httpStatus.OK);
    expect(resubmitted.body.guide.verification.status).toBe('pending');
    expect(resubmitted.body.guide.verification.reason).toBeNull();

    await request(app).post(`/v1/admin/guides/${profileId}/verify`).set(adminAuth).expect(httpStatus.OK);
    const alreadyVerified = await request(app)
      .post(`/v1/admin/guides/${profileId}/verify`)
      .set(adminAuth)
      .expect(httpStatus.CONFLICT);
    expect(alreadyVerified.body.errorCode).toBe('GUIDE_INVALID_STATUS');

    const guideSubmitAgain = await request(app)
      .post('/v1/guides/me/verification')
      .set(guideAuth)
      .expect(httpStatus.CONFLICT);
    expect(guideSubmitAgain.body.errorCode).toBe('GUIDE_INVALID_STATUS');
  });
});
