const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Tour, Attraction, Review, Booking } = require('../../src/models');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createTour = (overrides = {}) =>
  Tour.create({
    name: 'A test tour for reviews',
    duration: 5,
    maxGroupSize: 10,
    difficulty: 'easy',
    price: 100,
    summary: 'A short summary',
    description: 'A longer description for the test tour.',
    startDates: [new Date('2027-01-01')],
    ...overrides,
  });

const createBooking = (userId, tourId, overrides = {}) =>
  Booking.create({
    user: userId,
    tour: tourId,
    departureDate: new Date('2020-01-01T00:00:00.000Z'),
    partySize: 1,
    unitPriceMinor: 10000,
    totalPriceMinor: 10000,
    currency: 'USD',
    status: 'completed',
    completedAt: new Date(),
    cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 100 },
    ...overrides,
  });

describe('Review routes', () => {
  describe('target integrity', () => {
    test('should start a new tour unrated instead of at 4.5', async () => {
      const tour = await createTour();

      expect(tour.ratingsAverage).toBe(0);
      expect(tour.ratingsQuantity).toBe(0);
    });

    test('should start a new attraction unrated instead of at 4.5', async () => {
      const attraction = await Attraction.create({
        attractionName: 'A new unrated attraction',
        location: { type: 'Point', coordinates: [31.05, -17.82] },
      });

      expect(attraction.ratingsAverage).toBe(0);
      expect(attraction.ratingsQuantity).toBe(0);
    });

    test('should return 404 when the tour does not exist', async () => {
      await insertUsers([userOne]);
      const missingTourId = new mongoose.Types.ObjectId();

      const res = await request(app)
        .post(`/v1/tours/${missingTourId}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review for a tour that does not exist', rating: 5 })
        .expect(httpStatus.NOT_FOUND);

      expect(res.body).toMatchObject({ code: httpStatus.NOT_FOUND, message: 'Tour not found' });
      expect(await Review.countDocuments({})).toBe(0);
    });

    test('should return 404 when the attraction does not exist', async () => {
      await insertUsers([userOne]);
      const missingAttractionId = new mongoose.Types.ObjectId();

      const res = await request(app)
        .post(`/v1/attractions/${missingAttractionId}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review for an attraction that does not exist', rating: 5 })
        .expect(httpStatus.NOT_FOUND);

      expect(res.body).toMatchObject({ code: httpStatus.NOT_FOUND, message: 'Attraction not found' });
      expect(await Review.countDocuments({})).toBe(0);
    });
  });

  describe('POST /v1/tours/:tourId/reviews', () => {
    test('should create a review and update the tour rating cache', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id);

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A genuinely excellent experience', rating: 5 })
        .expect(httpStatus.CREATED);

      expect(res.body.status).toBe('success');
      expect(res.body.review).toMatchObject({
        review: 'A genuinely excellent experience',
        rating: 5,
        tour: tour._id.toHexString(),
        user: expect.anything(),
      });

      const dbReview = await Review.findById(res.body.review.id);
      expect(dbReview).not.toBeNull();

      const updatedTour = await Tour.findById(tour._id);
      expect(updatedTour.ratingsQuantity).toBe(1);
      expect(updatedTour.ratingsAverage).toBe(5);
    });

    test('should trim the review text before enforcing the length bounds', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id);

      await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: '   Short    ', rating: 5 })
        .expect(httpStatus.BAD_REQUEST);

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: '   A valid review   ', rating: 5 })
        .expect(httpStatus.CREATED);

      expect(res.body.review.review).toBe('A valid review');
      const dbReview = await Review.findById(res.body.review.id);
      expect(dbReview.review).toBe('A valid review');
    });
  });

  describe('review uniqueness', () => {
    test('should allow different users to review the same tour', async () => {
      await insertUsers([userOne, userTwo]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id);
      await createBooking(userTwo._id, tour._id);

      await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A genuinely excellent experience', rating: 5 })
        .expect(httpStatus.CREATED);

      await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userTwoAccessToken}`)
        .send({ review: 'Another excellent experience', rating: 4 })
        .expect(httpStatus.CREATED);

      expect(await Review.countDocuments({ tour: tour._id })).toBe(2);
    });

    test('should reject a second review from the same user with 409', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id);

      await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A genuinely excellent experience', rating: 5 })
        .expect(httpStatus.CREATED);

      await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A second review attempt', rating: 4 })
        .expect(httpStatus.CONFLICT);

      expect(await Review.countDocuments({ tour: tour._id })).toBe(1);
    });
  });

  describe('completed booking rule', () => {
    test('should reject a tour review without any booking with 403 REVIEW_BOOKING_REQUIRED', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review without a completed booking', rating: 5 })
        .expect(httpStatus.FORBIDDEN);

      expect(res.body.errorCode).toBe('REVIEW_BOOKING_REQUIRED');
      expect(await Review.countDocuments({})).toBe(0);
    });

    test('should reject a tour review when the booking is not completed', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id, { status: 'confirmed', completedAt: null });

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review for a confirmed but incomplete booking', rating: 5 })
        .expect(httpStatus.FORBIDDEN);

      expect(res.body.errorCode).toBe('REVIEW_BOOKING_REQUIRED');
    });

    test('should reject a tour review when a completed booking has no completedAt', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id, { completedAt: null });

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review for a completion without a timestamp', rating: 5 })
        .expect(httpStatus.FORBIDDEN);

      expect(res.body.errorCode).toBe('REVIEW_BOOKING_REQUIRED');
    });

    test('should reject a tour review when the activity has not ended', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id, { departureDate: new Date('2099-01-01T00:00:00.000Z') });

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review before the activity has ended', rating: 5 })
        .expect(httpStatus.FORBIDDEN);

      expect(res.body.errorCode).toBe('REVIEW_ACTIVITY_NOT_COMPLETED');
      expect(await Review.countDocuments({})).toBe(0);
    });

    test('should reject a tour review when only another user has an eligible booking', async () => {
      await insertUsers([userOne, userTwo]);
      const tour = await createTour();
      await createBooking(userTwo._id, tour._id);

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review using someone else booking', rating: 5 })
        .expect(httpStatus.FORBIDDEN);

      expect(res.body.errorCode).toBe('REVIEW_BOOKING_REQUIRED');
    });

    test('should allow a tour review once the activity has ended', async () => {
      await insertUsers([userOne]);
      const tour = await createTour({ duration: 5 });
      await createBooking(userOne._id, tour._id, {
        departureDate: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000),
      });

      const res = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review after the tour has ended', rating: 5 })
        .expect(httpStatus.CREATED);

      expect(res.body.review.tour).toBe(tour._id.toHexString());
    });

    test('should allow an attraction review for a completed tour booking of that attraction', async () => {
      await insertUsers([userOne]);
      const attraction = await Attraction.create({
        attractionName: 'A reviewed attraction',
        location: { type: 'Point', coordinates: [31.05, -17.82] },
      });
      const tour = await createTour({ attraction: attraction._id });
      await createBooking(userOne._id, tour._id);

      const res = await request(app)
        .post(`/v1/attractions/${attraction._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review for the booked attraction', rating: 5 })
        .expect(httpStatus.CREATED);

      expect(res.body.review.attraction).toBe(attraction._id.toHexString());
    });

    test('should reject an attraction review without an eligible booking', async () => {
      await insertUsers([userOne]);
      const attraction = await Attraction.create({
        attractionName: 'An unbooked attraction',
        location: { type: 'Point', coordinates: [31.05, -17.82] },
      });

      const res = await request(app)
        .post(`/v1/attractions/${attraction._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A review without a booking for the attraction', rating: 5 })
        .expect(httpStatus.FORBIDDEN);

      expect(res.body.errorCode).toBe('REVIEW_BOOKING_REQUIRED');
    });
  });

  describe('PATCH /v1/tours/:tourId/reviews/:reviewId', () => {
    test('should allow the original reviewer to update the review', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      const review = await Review.create({
        review: 'A genuinely excellent experience',
        rating: 5,
        tour: tour._id,
        user: userOne._id,
      });

      const res = await request(app)
        .patch(`/v1/tours/${tour._id}/reviews/${review._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ rating: 4 })
        .expect(httpStatus.OK);

      expect(res.body.review.rating).toBe(4);

      const updatedTour = await Tour.findById(tour._id);
      expect(updatedTour.ratingsQuantity).toBe(1);
      expect(updatedTour.ratingsAverage).toBe(4);
    });

    test('should trim the review text on update before enforcing the length bounds', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      const review = await Review.create({
        review: 'A genuinely excellent experience',
        rating: 5,
        tour: tour._id,
        user: userOne._id,
      });

      await request(app)
        .patch(`/v1/tours/${tour._id}/reviews/${review._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: '   Short    ' })
        .expect(httpStatus.BAD_REQUEST);

      const res = await request(app)
        .patch(`/v1/tours/${tour._id}/reviews/${review._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: '   Updated review text   ' })
        .expect(httpStatus.OK);

      expect(res.body.review.review).toBe('Updated review text');
      expect((await Review.findById(review._id)).review).toBe('Updated review text');
    });
  });

  describe('PATCH /v1/reviews/:reviewId', () => {
    test('should update a review through the flat route without a target param', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      const review = await Review.create({
        review: 'A genuinely excellent experience',
        rating: 5,
        tour: tour._id,
        user: userOne._id,
      });

      const res = await request(app)
        .patch(`/v1/reviews/${review._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ rating: 4 })
        .expect(httpStatus.OK);

      expect(res.body.review.rating).toBe(4);
    });
  });

  describe('DELETE /v1/tours/:tourId/reviews/:reviewId', () => {
    test('should delete a review and recalculate the tour rating cache', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();
      await createBooking(userOne._id, tour._id);

      const created = await request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .send({ review: 'A genuinely excellent experience', rating: 5 })
        .expect(httpStatus.CREATED);
      const review = { _id: created.body.review.id };

      await request(app)
        .delete(`/v1/tours/${tour._id}/reviews/${review._id}`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.OK);

      expect(await Review.findById(review._id)).toBeNull();

      const updatedTour = await Tour.findById(tour._id);
      expect(updatedTour.ratingsQuantity).toBe(0);
      expect(updatedTour.ratingsAverage).toBe(0);
    });

    test('should allow an admin to moderate another user review', async () => {
      await insertUsers([userOne, admin]);
      const tour = await createTour();
      const review = await Review.create({
        review: 'A genuinely excellent experience',
        rating: 5,
        tour: tour._id,
        user: userOne._id,
      });

      await request(app)
        .delete(`/v1/tours/${tour._id}/reviews/${review._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);

      expect(await Review.findById(review._id)).toBeNull();
    });

    test('should forbid deleting another user review', async () => {
      await insertUsers([userOne, userTwo]);
      const tour = await createTour();
      const review = await Review.create({
        review: 'A genuinely excellent experience',
        rating: 5,
        tour: tour._id,
        user: userOne._id,
      });

      await request(app)
        .delete(`/v1/tours/${tour._id}/reviews/${review._id}`)
        .set('Authorization', `Bearer ${userTwoAccessToken}`)
        .expect(httpStatus.FORBIDDEN);

      expect(await Review.findById(review._id)).not.toBeNull();
    });
  });
});

describe('flat review creation and idempotency', () => {
  test('should create a review through the flat POST /v1/reviews route', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    await createBooking(userOne._id, tour._id);

    const res = await request(app)
      .post('/v1/reviews')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ tour: tour._id.toHexString(), review: 'A flat-route review is valid', rating: 5 })
      .expect(httpStatus.CREATED);

    expect(res.body.review.tour).toBe(tour._id.toHexString());
    expect(await Review.countDocuments({ tour: tour._id })).toBe(1);
  });

  test('should replay the same Idempotency-Key without creating a second review', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    await createBooking(userOne._id, tour._id);
    const body = { tour: tour._id.toHexString(), review: 'An idempotent review body', rating: 5 };

    const first = await request(app)
      .post('/v1/reviews')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'review-key-0001')
      .send(body)
      .expect(httpStatus.CREATED);

    const second = await request(app)
      .post('/v1/reviews')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'review-key-0001')
      .send(body)
      .expect(httpStatus.CREATED);

    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.review.id).toBe(first.body.review.id);
    expect(await Review.countDocuments({ tour: tour._id })).toBe(1);
  });

  test('should reject reuse of an Idempotency-Key with a different body', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    await createBooking(userOne._id, tour._id);

    await request(app)
      .post('/v1/reviews')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'review-key-0002')
      .send({ tour: tour._id.toHexString(), review: 'The first idempotent body', rating: 5 })
      .expect(httpStatus.CREATED);

    const res = await request(app)
      .post('/v1/reviews')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'review-key-0002')
      .send({ tour: tour._id.toHexString(), review: 'A different idempotent body', rating: 4 })
      .expect(httpStatus.CONFLICT);

    expect(res.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await Review.countDocuments({ tour: tour._id })).toBe(1);
  });
});
