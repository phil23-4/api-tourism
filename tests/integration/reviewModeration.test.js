const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Review, Tour } = require('../../src/models');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createTour = (overrides = {}) =>
  Tour.create({
    name: 'A tour with moderatable reviews',
    duration: 3,
    maxGroupSize: 10,
    difficulty: 'easy',
    price: 100,
    summary: 'Short summary',
    description: 'A longer description for moderation tests.',
    startDates: [new Date('2027-02-01')],
    ...overrides,
  });

const createReview = (user, tour, overrides = {}) =>
  Review.create({
    review: 'A review that will be reported for moderation',
    rating: 5,
    user: user._id,
    tour: tour._id,
    authorSnapshot: { username: user.username },
    ...overrides,
  });

describe('Review moderation routes', () => {
  let tour;
  let review;

  beforeEach(async () => {
    await insertUsers([userOne, userTwo, admin]);
    tour = await createTour();
    review = await createReview(userTwo, tour);
  });

  test('reports a review, flags it, and records an audit event', async () => {
    const res = await request(app)
      .post(`/v1/reviews/${review._id}/report`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'spam', details: 'Promotional text' })
      .expect(httpStatus.CREATED);

    expect(res.body.report).toMatchObject({
      review: review._id.toHexString(),
      reason: 'spam',
      details: 'Promotional text',
      status: 'pending',
    });
    const updated = await Review.findById(review._id);
    expect(updated.status).toBe('flagged');
    expect(updated.reportedCount).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'review.reported', resourceId: review._id })).toBe(1);
  });

  test('rejects duplicate and self reports', async () => {
    await request(app)
      .post(`/v1/reviews/${review._id}/report`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'abuse' })
      .expect(httpStatus.CREATED);

    const duplicate = await request(app)
      .post(`/v1/reviews/${review._id}/report`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'abuse' })
      .expect(httpStatus.CONFLICT);
    expect(duplicate.body.errorCode).toBe('REVIEW_ALREADY_REPORTED');

    const own = await request(app)
      .post(`/v1/reviews/${review._id}/report`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ reason: 'abuse' })
      .expect(httpStatus.FORBIDDEN);
    expect(own.body.errorCode).toBe('CANNOT_REPORT_OWN_REVIEW');
  });

  test('requires a valid report reason and rejects unknown reviews', async () => {
    await request(app)
      .post(`/v1/reviews/${review._id}/report`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'not-a-reason' })
      .expect(httpStatus.BAD_REQUEST);

    await request(app)
      .post('/v1/reviews/64b000000000000000000000/report')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'spam' })
      .expect(httpStatus.NOT_FOUND);
  });

  test('exposes the moderation queue to admins only', async () => {
    await request(app)
      .post(`/v1/reviews/${review._id}/report`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'false_information' })
      .expect(httpStatus.CREATED);

    await request(app)
      .get('/v1/reviews/reports')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);

    const res = await request(app)
      .get('/v1/reviews/reports')
      .query({ status: 'pending', reason: 'false_information' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.reports).toMatchObject({
      page: 1,
      totalResults: 1,
    });
    expect(res.body.reports.results[0].reason).toBe('false_information');
  });

  test('resolving a report hides the review, recalculates ratings, and restores it on moderation', async () => {
    await Review.calcAverageRatings(tour._id, undefined);
    expect((await Tour.findById(tour._id)).ratingsQuantity).toBe(1);

    const reported = await request(app)
      .post(`/v1/reviews/${review._id}/report`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'spam' })
      .expect(httpStatus.CREATED);

    const resolved = await request(app)
      .patch(`/v1/reviews/reports/${reported.body.report.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'resolved', action: 'hide', resolution: 'Removed as spam' })
      .expect(httpStatus.OK);

    expect(resolved.body.report.status).toBe('resolved');
    expect(resolved.body.review.status).toBe('hidden');
    expect((await Tour.findById(tour._id)).ratingsQuantity).toBe(0);

    const hiddenFromPublic = await request(app)
      .get('/v1/reviews')
      .query({ tour: tour._id.toHexString() })
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(hiddenFromPublic.body.review.totalResults).toBe(0);

    const adminView = await request(app)
      .get('/v1/reviews')
      .query({ tour: tour._id.toHexString(), includeHidden: true })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(adminView.body.review.totalResults).toBe(1);

    // A resolved report cannot be resolved twice.
    await request(app)
      .patch(`/v1/reviews/reports/${reported.body.report.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'dismissed' })
      .expect(httpStatus.CONFLICT);

    await request(app)
      .patch(`/v1/reviews/${review._id}/status`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'published' })
      .expect(httpStatus.OK);

    expect((await Review.findById(review._id)).status).toBe('published');
    expect((await Tour.findById(tour._id)).ratingsQuantity).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'review.moderated' })).toBeGreaterThanOrEqual(2);
    expect(await AuditEvent.countDocuments({ action: 'review.report_resolved' })).toBe(1);
  });

  test('only admins can change review status directly', async () => {
    await request(app)
      .patch(`/v1/reviews/${review._id}/status`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ status: 'hidden' })
      .expect(httpStatus.FORBIDDEN);

    await request(app)
      .patch(`/v1/reviews/${review._id}/status`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'hidden', reason: 'Policy violation' })
      .expect(httpStatus.OK);

    expect((await Review.findById(review._id)).moderationReason).toBe('Policy violation');
  });
});
