const request = require('supertest');
const mongoose = require('mongoose');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Tour, Destination, AuditEvent, Review } = require('../../src/models');
const { insertUsers, admin, userOne, userTwo } = require('../fixtures/user.fixture');
const { adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const tourBody = (name, createdAt) => ({
  name,
  duration: 1,
  maxGroupSize: 1,
  difficulty: 'easy',
  price: 10,
  description: `${name} description`,
  ...(createdAt ? { createdAt } : {}),
});

const destinationBody = (name) => ({
  name,
  summary: `${name} summary`,
  location: { type: 'Point', coordinates: [31.05, -17.83] },
});

describe('Cursor pagination', () => {
  test('walks a collection with stable order and no duplicates', async () => {
    await Tour.create([
      tourBody('Cursor Tour Alpha'),
      tourBody('Cursor Tour Bravo'),
      tourBody('Cursor Tour Charlie'),
      tourBody('Cursor Tour Delta'),
      tourBody('Cursor Tour Echo'),
    ]);

    const first = await request(app)
      .get('/v1/tours')
      .query({ pagination: 'cursor', limit: 2, sortBy: 'name:asc' })
      .expect(httpStatus.OK);
    expect(first.body.tour).toEqual({
      results: expect.any(Array),
      limit: 2,
      nextCursor: expect.any(String),
    });
    expect(first.body.tour).not.toHaveProperty('page');
    expect(first.body.tour).not.toHaveProperty('totalResults');

    const names = first.body.tour.results.map((tour) => tour.name);
    let cursor = first.body.tour.nextCursor;
    while (cursor) {
      // eslint-disable-next-line no-await-in-loop
      const page = await request(app).get('/v1/tours').query({ cursor, limit: 2, sortBy: 'name:asc' }).expect(httpStatus.OK);
      names.push(...page.body.tour.results.map((tour) => tour.name));
      cursor = page.body.tour.nextCursor;
    }

    expect(names).toEqual([
      'Cursor Tour Alpha',
      'Cursor Tour Bravo',
      'Cursor Tour Charlie',
      'Cursor Tour Delta',
      'Cursor Tour Echo',
    ]);
  });

  test('uses the createdAt + _id default sort and returns a null nextCursor on the last page', async () => {
    const base = new Date('2026-01-01T00:00:00.000Z').getTime();
    await Tour.create([
      tourBody('Created Second Tour', new Date(base + 2000)),
      tourBody('Created First Tour', new Date(base + 1000)),
      tourBody('Created Third Tour', new Date(base + 3000)),
    ]);

    const first = await request(app).get('/v1/tours').query({ pagination: 'cursor', limit: 2 }).expect(httpStatus.OK);
    expect(first.body.tour.results.map((tour) => tour.name)).toEqual(['Created First Tour', 'Created Second Tour']);

    const second = await request(app)
      .get('/v1/tours')
      .query({ cursor: first.body.tour.nextCursor, limit: 2 })
      .expect(httpStatus.OK);
    expect(second.body.tour.results.map((tour) => tour.name)).toEqual(['Created Third Tour']);
    expect(second.body.tour.nextCursor).toBeNull();
  });

  test('rejects malformed cursors, sort mismatches and page+cursor combinations', async () => {
    await Tour.create([tourBody('Invalid Cursor Tour'), tourBody('Second Cursor Tour')]);

    const malformed = await request(app)
      .get('/v1/tours')
      .query({ cursor: 'not-a-valid-cursor' })
      .expect(httpStatus.BAD_REQUEST);
    expect(malformed.body.errorCode).toBe('INVALID_CURSOR');

    const first = await request(app)
      .get('/v1/tours')
      .query({ pagination: 'cursor', limit: 1, sortBy: 'name:asc' })
      .expect(httpStatus.OK);
    const mismatch = await request(app)
      .get('/v1/tours')
      .query({ cursor: first.body.tour.nextCursor, sortBy: 'price:asc' })
      .expect(httpStatus.BAD_REQUEST);
    expect(mismatch.body.errorCode).toBe('INVALID_CURSOR');

    const combined = await request(app)
      .get('/v1/tours')
      .query({ pagination: 'cursor', page: 2 })
      .expect(httpStatus.BAD_REQUEST);
    expect(combined.body.errorCode).toBe('VALIDATION_ERROR');
  });

  test('works on destinations and on the newest-first audit event log', async () => {
    await insertUsers([admin]);
    await Destination.create([destinationBody('Cursor Destination One'), destinationBody('Cursor Destination Two')]);

    const destinations = await request(app)
      .get('/v1/destinations')
      .query({ pagination: 'cursor', limit: 1 })
      .expect(httpStatus.OK);
    expect(destinations.body.destinations.results).toHaveLength(1);
    expect(destinations.body.destinations.nextCursor).toEqual(expect.any(String));

    const resourceId = new mongoose.Types.ObjectId();
    await AuditEvent.create([
      { action: 'content.deleted', resourceType: 'tour', resourceId, metadata: { index: 1 } },
      { action: 'content.deleted', resourceType: 'tour', resourceId, metadata: { index: 2 } },
      { action: 'content.deleted', resourceType: 'tour', resourceId, metadata: { index: 3 } },
    ]);

    const auditFirst = await request(app)
      .get('/v1/audit-events')
      .query({ pagination: 'cursor', limit: 2 })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(auditFirst.body.auditEvents.results).toHaveLength(2);
    expect(auditFirst.body.auditEvents.nextCursor).toEqual(expect.any(String));

    const auditSecond = await request(app)
      .get('/v1/audit-events')
      .query({ cursor: auditFirst.body.auditEvents.nextCursor, limit: 2 })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(auditSecond.body.auditEvents.results).toHaveLength(1);
    expect(auditSecond.body.auditEvents.nextCursor).toBeNull();

    const auditPage = await request(app)
      .get('/v1/audit-events')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(auditPage.body.auditEvents).toMatchObject({ page: 1, limit: 25, totalResults: 3 });
  });

  test('supports cursor mode for reviews and the admin user list', async () => {
    await insertUsers([admin, userOne, userTwo]);
    await Review.create([
      { review: 'Cursor review number one', rating: 5, user: userOne._id },
      { review: 'Cursor review number two', rating: 4, user: userOne._id },
    ]);

    const reviews = await request(app)
      .get('/v1/reviews')
      .query({ pagination: 'cursor', limit: 1, sortBy: 'createdAt' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(reviews.body.review.results).toHaveLength(1);
    expect(reviews.body.review.nextCursor).toEqual(expect.any(String));

    const nextReviews = await request(app)
      .get('/v1/reviews')
      .query({ cursor: reviews.body.review.nextCursor, limit: 1, sortBy: 'createdAt' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(nextReviews.body.review.results).toHaveLength(1);
    expect(nextReviews.body.review.nextCursor).toBeNull();

    const users = await request(app)
      .get('/v1/users')
      .query({ pagination: 'cursor', limit: 1 })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(users.body.users.results).toHaveLength(1);
    expect(users.body.users.nextCursor).toEqual(expect.any(String));
  });

  test('keeps the default offset pagination unchanged', async () => {
    await Tour.create([tourBody('Offset Tour One'), tourBody('Offset Tour Two')]);
    const res = await request(app).get('/v1/tours').query({ limit: 1, page: 2 }).expect(httpStatus.OK);
    expect(res.body.tour).toMatchObject({
      page: 2,
      limit: 1,
      totalPages: 2,
      totalResults: 2,
    });
    expect(res.body.tour).not.toHaveProperty('nextCursor');
  });
});
