const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Tour, Review } = require('../../src/models');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createTour = () =>
  Tour.create({
    name: 'A test tour for reviews',
    duration: 5,
    maxGroupSize: 10,
    difficulty: 'easy',
    price: 100,
    summary: 'A short summary',
    description: 'A longer description for the test tour.',
    startDates: [new Date('2027-01-01')],
  });

describe('Review routes', () => {
  describe('POST /v1/tours/:tourId/reviews', () => {
    test('should create a review and update the tour rating cache', async () => {
      await insertUsers([userOne]);
      const tour = await createTour();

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
  });

  describe('review uniqueness', () => {
    test('should allow different users to review the same tour', async () => {
      await insertUsers([userOne, userTwo]);
      const tour = await createTour();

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
      expect(updatedTour.ratingsAverage).toBe(4.5);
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
