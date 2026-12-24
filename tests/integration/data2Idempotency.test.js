const request = require('supertest');
const express = require('express');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, IdempotencyKey, Review, Tour } = require('../../src/models');
const { userOne, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken } = require('../fixtures/token.fixture');
const idempotency = require('../../src/middlewares/idempotency');
const { publicAccessLimiter } = require('../../src/middlewares/rateLimiter');

setupTestDB();

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const createTour = () =>
  Tour.create({
    name: 'DATA-2 idempotency booking tour',
    duration: 2,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to test DATA-2 idempotency boundaries.',
    startDates: [futureDate()],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
  });

const bookingBody = (tour) => ({
  tour: tour._id.toHexString(),
  departureDate: tour.startDates[0].toISOString().slice(0, 10),
  partySize: 1,
});

const book = (body, key) =>
  request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .set('Idempotency-Key', key)
    .send(body);

describe('DATA-2 idempotency completion and domain dedupe', () => {
  test('a completion-save failure is explicit and does not allow a duplicate mutation', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const body = bookingBody(tour);
    const key = 'data2-booking-completion-key';

    const updateSpy = jest
      .spyOn(IdempotencyKey, 'updateOne')
      .mockRejectedValueOnce(new Error('idempotency store unavailable'));
    const failed = await book(body, key).expect(httpStatus.INTERNAL_SERVER_ERROR);
    updateSpy.mockRestore();

    expect(failed.body.errorCode).toBe('IDEMPOTENCY_COMPLETION_FAILED');
    const firstBooking = await Booking.findOne({ user: userOne._id });
    expect(firstBooking).not.toBeNull();
    expect(await Booking.countDocuments({ user: userOne._id })).toBe(1);

    const record = await IdempotencyKey.findOne({ key });
    expect(record.state).toBe('processing');

    const inProgress = await book(body, key).expect(httpStatus.CONFLICT);
    expect(inProgress.body.errorCode).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect(await Booking.countDocuments({ user: userOne._id })).toBe(1);

    // Simulate the completion record being lost. The domain-level key must
    // return the same booking, not create a second reservation.
    await IdempotencyKey.deleteMany({ key });
    const recovered = await book(body, key).expect(httpStatus.CREATED);
    expect(recovered.body.booking.id).toBe(firstBooking._id.toHexString());
    expect(await Booking.countDocuments({ user: userOne._id })).toBe(1);
  });

  test('a stale processing record is treated as in-progress, not as a safe retry', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const body = bookingBody(tour);
    const key = 'data2-booking-stale-key';
    const created = await book(body, key).expect(httpStatus.CREATED);

    await IdempotencyKey.collection.updateOne(
      { key },
      {
        $set: {
          state: 'processing',
          responseStatus: null,
          responseBody: null,
          contentType: null,
          updatedAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
        },
      }
    );

    const stale = await book(body, key).expect(httpStatus.CONFLICT);
    expect(stale.body.errorCode).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect(await Booking.countDocuments({ user: userOne._id })).toBe(1);
    expect((await Booking.findById(created.body.booking.id))._id.toString()).toBe(created.body.booking.id);
  });

  test('review creation replays by its domain key after the middleware record is lost', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    await Booking.create({
      user: userOne._id,
      tour: tour._id,
      departureDate: new Date('2020-01-01T00:00:00.000Z'),
      partySize: 1,
      unitPriceMinor: 10000,
      totalPriceMinor: 10000,
      currency: 'USD',
      status: 'completed',
      completedAt: new Date(),
      cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 100 },
    });
    const body = { review: 'A DATA-2 idempotent review for the tour', rating: 5 };
    const key = 'data2-review-domain-key';
    const send = () =>
      request(app)
        .post(`/v1/tours/${tour._id}/reviews`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .set('Idempotency-Key', key)
        .send(body);
    const first = await send().expect(httpStatus.CREATED);
    expect(await Review.countDocuments({ user: userOne._id, tour: tour._id })).toBe(1);

    await IdempotencyKey.deleteMany({ key });
    const retried = await send().expect(httpStatus.CREATED);
    expect(retried.body.review.id).toBe(first.body.review.id);
    expect(await Review.countDocuments({ user: userOne._id, tour: tour._id })).toBe(1);
    expect((await Tour.findById(tour._id)).ratingsQuantity).toBe(1);
  });

  test('a 204 success is stored as a completed replay instead of being discarded', async () => {
    await insertUsers([userOne]);
    const miniApp = express();
    miniApp.use(express.json());
    miniApp.use((req, res, next) => {
      req.user = { id: userOne._id };
      req.id = 'data2-204-test';
      next();
    });
    miniApp.post('/no-content', publicAccessLimiter, idempotency, (req, res) => {
      res.status(httpStatus.NO_CONTENT).send();
    });
    const key = 'data2-204-key';

    const first = await request(miniApp).post('/no-content').set('Idempotency-Key', key).send({ value: 1 });
    expect(first.status).toBe(httpStatus.NO_CONTENT);
    const record = await IdempotencyKey.findOne({ key });
    expect(record).toMatchObject({ state: 'completed', responseStatus: httpStatus.NO_CONTENT });

    const replay = await request(miniApp).post('/no-content').set('Idempotency-Key', key).send({ value: 1 });
    expect(replay.status).toBe(httpStatus.NO_CONTENT);
    expect(replay.headers['idempotent-replayed']).toBe('true');
  });
});
