const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Tour, Destination } = require('../../src/models');
const { insertUsers, userOne, admin } = require('../fixtures/user.fixture');
const { adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const tourBody = (overrides = {}) => ({
  name: 'Envelope Test Tour',
  duration: 1,
  maxGroupSize: 1,
  difficulty: 'easy',
  price: 10,
  description: 'Envelope test tour',
  ...overrides,
});

const destinationBody = (overrides = {}) => ({
  name: 'Envelope Destination',
  summary: 'Envelope destination summary',
  location: { type: 'Point', coordinates: [31.05, -17.83] },
  ...overrides,
});

describe('v2 response envelope', () => {
  test('wraps list results in data/meta while /v1 keeps its legacy shape', async () => {
    await Tour.create([tourBody({ name: 'First Envelope Tour' }), tourBody({ name: 'Second Envelope Tour' })]);

    const v2 = await request(app).get('/v2/tours').query({ limit: 1 }).expect(httpStatus.OK);
    expect(v2.body).toEqual({
      status: 'success',
      data: [expect.objectContaining({ name: 'First Envelope Tour' })],
      meta: { pagination: { page: 1, limit: 1, totalPages: 2, totalResults: 2 } },
    });
    expect(v2.body).not.toHaveProperty('tour');

    const v1 = await request(app).get('/v1/tours').query({ limit: 1 }).expect(httpStatus.OK);
    expect(v1.body.status).toBe('success');
    expect(v1.body.tour).toMatchObject({ page: 1, limit: 1, totalPages: 2, totalResults: 2 });
    expect(v1.body.tour.results).toHaveLength(1);
    expect(v1.body).not.toHaveProperty('data');
  });

  test('unwraps a single resource and raw document responses into data', async () => {
    const tour = await Tour.create(tourBody());
    const tourRes = await request(app).get(`/v2/tours/${tour._id}`).expect(httpStatus.OK);
    expect(tourRes.body).toEqual({ status: 'success', data: expect.objectContaining({ id: tour._id.toHexString() }) });

    const destination = await Destination.create(destinationBody());
    const destinationRes = await request(app).get(`/v2/destinations/${destination._id}`).expect(httpStatus.OK);
    expect(destinationRes.body.status).toBe('success');
    expect(destinationRes.body.data.id).toBe(destination._id.toHexString());
    expect(destinationRes.body).not.toHaveProperty('destination');
  });

  test('normalizes res.send(object) success bodies (auth login) into data', async () => {
    await insertUsers([{ ...userOne, isEmailVerified: true }]);
    const res = await request(app)
      .post('/v2/auth/login')
      .send({ email: userOne.email, password: 'password1' })
      .expect(httpStatus.OK);
    expect(res.body.status).toBe('success');
    expect(res.body.data.user.email).toBe(userOne.email);
    expect(res.body.data.tokens.access.token).toEqual(expect.any(String));
    expect(res.body).not.toHaveProperty('tokens');
  });

  test('normalizes 4xx validation errors and 404 errors into the v2 error envelope', async () => {
    const invalid = await request(app).get('/v2/tours/not-an-object-id').expect(httpStatus.BAD_REQUEST);
    expect(invalid.body).toEqual({
      status: 'fail',
      error: { code: 'VALIDATION_ERROR', message: expect.any(String) },
    });

    const missing = await request(app).get('/v2/definitely-not-a-route').expect(httpStatus.NOT_FOUND);
    expect(missing.body).toEqual({
      status: 'fail',
      error: { code: 'NOT_FOUND', message: 'Not found' },
    });
  });

  test('normalizes nested paginated objects and cursor pagination for v2 clients', async () => {
    await Tour.create([tourBody({ name: 'Cursor Envelope One' }), tourBody({ name: 'Cursor Envelope Two' })]);

    const first = await request(app).get('/v2/tours').query({ pagination: 'cursor', limit: 1 }).expect(httpStatus.OK);
    expect(first.body.status).toBe('success');
    expect(first.body.data).toHaveLength(1);
    expect(first.body.meta.pagination).toMatchObject({ limit: 1, nextCursor: expect.any(String) });
    expect(first.body.meta.pagination).not.toHaveProperty('page');

    const second = await request(app)
      .get('/v2/tours')
      .query({ pagination: 'cursor', limit: 1, cursor: first.body.meta.pagination.nextCursor })
      .expect(httpStatus.OK);
    expect(second.body.data).toHaveLength(1);
    expect(second.body.data[0].name).not.toBe(first.body.data[0].name);
  });

  test('keeps 204 No Content responses empty under /v2', async () => {
    await insertUsers([admin]);
    const destination = await Destination.create(destinationBody());
    const res = await request(app)
      .delete(`/v2/destinations/${destination._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);
    expect(res.text).toBe('');
  });

  test('leaves v1 error bodies unchanged', async () => {
    const res = await request(app).get('/v1/definitely-not-a-route').expect(httpStatus.NOT_FOUND);
    expect(res.body).toMatchObject({ code: 404, errorCode: 'NOT_FOUND', message: 'Not found' });
    expect(res.body).not.toHaveProperty('error');
  });
});
