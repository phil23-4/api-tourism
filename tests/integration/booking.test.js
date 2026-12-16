const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, Tour, TourDeparture } = require('../../src/models');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createTour = (overrides = {}) =>
  Tour.create({
    name: 'A booking test tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to exercise the booking domain.',
    startDates: [new Date('2027-02-01T00:00:00.000Z')],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
    ...overrides,
  });

const book = (token, tourId, body = {}) =>
  request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${token}`)
    .send({ tour: tourId, departureDate: '2027-02-01', partySize: 2, ...body });

describe('Booking routes', () => {
  test('creates a pending booking with a currency-aware price snapshot and reserves capacity', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();

    const res = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    expect(res.body.booking).toMatchObject({
      status: 'pending',
      paymentStatus: 'unpaid',
      currency: 'USD',
      partySize: 2,
      unitPriceMinor: 10000,
      totalPriceMinor: 20000,
    });
    expect(res.body.booking.holdExpiresAt).toBeTruthy();

    const departure = await TourDeparture.findOne({ tour: tour._id });
    expect(departure.capacity).toBe(4);
    expect(departure.remaining).toBe(2);
  });

  test('supports a ZiG price snapshot without implicit conversion', async () => {
    await insertUsers([userOne]);
    const tour = await createTour({ currency: 'ZiG', price: 250 });

    const res = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    expect(res.body.booking.currency).toBe('ZiG');
    expect(res.body.booking.totalPriceMinor).toBe(50000);
  });

  test('rejects a departure date the tour does not run', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const res = await book(userOneAccessToken, tour._id.toHexString(), { departureDate: '2027-02-02' }).expect(
      httpStatus.BAD_REQUEST
    );

    expect(res.body.errorCode).toBe('INVALID_DEPARTURE');
  });

  test('rejects departure dates that are not exact YYYY-MM-DD calendar dates', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();

    await Promise.all(
      ['2027-02-01T00:00:00.000Z', '2027-2-1', '2027-02-30', 'not-a-date'].map(async (departureDate) => {
        const res = await book(userOneAccessToken, tour._id.toHexString(), { departureDate }).expect(httpStatus.BAD_REQUEST);

        expect(res.body.errorCode).toBe('VALIDATION_ERROR');
      })
    );

    expect(await Booking.countDocuments({ tour: tour._id })).toBe(0);
  });

  test('rejects a party larger than the tour maximum', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const res = await book(userOneAccessToken, tour._id.toHexString(), { partySize: 5 }).expect(httpStatus.CONFLICT);

    expect(res.body.errorCode).toBe('BOOKING_CAPACITY_EXCEEDED');
  });

  test('rejects overbooking atomically', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();

    await book(userOneAccessToken, tour._id.toHexString(), { partySize: 3 }).expect(httpStatus.CREATED);
    const res = await book(userOneAccessToken, tour._id.toHexString(), { partySize: 2 }).expect(httpStatus.CONFLICT);

    expect(res.body.errorCode).toBe('BOOKING_SOLD_OUT');
    const departure = await TourDeparture.findOne({ tour: tour._id });
    expect(departure.remaining).toBe(1);
  });

  test('handles concurrent reservations without overselling', async () => {
    await insertUsers([userOne, userTwo]);
    const tour = await createTour({ maxGroupSize: 4 });

    const [first, second] = await Promise.all([
      book(userOneAccessToken, tour._id.toHexString(), { partySize: 3 }),
      book(userTwoAccessToken, tour._id.toHexString(), { partySize: 3 }),
    ]);

    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([httpStatus.CREATED, httpStatus.CONFLICT]);
    expect(await Booking.countDocuments({ tour: tour._id })).toBe(1);
    const departure = await TourDeparture.findOne({ tour: tour._id });
    expect(departure.remaining).toBe(1);
  });

  test('returns public availability and reflects reservations', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    await book(userOneAccessToken, tour._id.toHexString(), { partySize: 2 }).expect(httpStatus.CREATED);

    const res = await request(app)
      .get(`/v1/bookings/availability/${tour._id.toHexString()}`)
      .query({ date: '2027-02-01' })
      .expect(httpStatus.OK);

    expect(res.body.availability[0]).toMatchObject({ capacity: 4, remaining: 2, booked: 2, currency: 'USD' });
  });

  test('rejects an availability date that is not an exact YYYY-MM-DD calendar date', async () => {
    const tour = await createTour();

    await Promise.all(
      ['2027-02-01T00:00:00.000Z', '2027-2-1', '2027-02-30', 'not-a-date'].map(async (date) => {
        const res = await request(app)
          .get(`/v1/bookings/availability/${tour._id.toHexString()}`)
          .query({ date })
          .expect(httpStatus.BAD_REQUEST);

        expect(res.body.errorCode).toBe('VALIDATION_ERROR');
      })
    );
  });

  test('cancels a booking and releases capacity', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const created = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    const res = await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'Plans changed' })
      .expect(httpStatus.OK);

    expect(res.body.booking.status).toBe('cancelled');
    const departure = await TourDeparture.findOne({ tour: tour._id });
    expect(departure.remaining).toBe(4);
  });

  test('allows an admin to confirm and complete a booking', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    const created = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/confirm`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    const completed = await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/complete`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(completed.body.booking.status).toBe('completed');
    expect(completed.body.booking.completedAt).toBeTruthy();
  });

  test('rejects confirming a pending booking whose hold has expired', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    const created = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    await Booking.updateOne({ _id: created.body.booking.id }, { $set: { holdExpiresAt: new Date(Date.now() - 60 * 1000) } });

    const res = await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/confirm`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.CONFLICT);

    expect(res.body.errorCode).toBe('BOOKING_HOLD_EXPIRED');
    const booking = await Booking.findById(created.body.booking.id);
    expect(booking.status).toBe('pending');
    expect(booking.confirmedAt).toBeFalsy();
    const departure = await TourDeparture.findOne({ tour: tour._id });
    expect(departure.remaining).toBe(2);
  });

  test('allows confirming an expired pending hold when payment has already succeeded', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    const created = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    await Booking.updateOne(
      { _id: created.body.booking.id },
      { $set: { status: 'pending', paymentStatus: 'paid', holdExpiresAt: new Date(Date.now() - 60 * 1000) } }
    );

    const res = await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/confirm`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.booking.status).toBe('confirmed');
    expect(res.body.booking.holdExpiresAt).toBeNull();
  });

  test('allows an admin to mark a confirmed booking no-show', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    const created = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/confirm`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    const res = await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/no-show`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.booking.status).toBe('no-show');
  });

  test('enforces owner access and admin visibility', async () => {
    await insertUsers([userOne, userTwo, admin]);
    const tour = await createTour();
    const created = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    await request(app)
      .get(`/v1/bookings/${created.body.booking.id}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.FORBIDDEN);

    await request(app)
      .get(`/v1/bookings/${created.body.booking.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    const ownerList = await request(app)
      .get('/v1/bookings')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.OK);
    expect(ownerList.body.bookings.totalResults).toBe(0);

    const adminList = await request(app)
      .get('/v1/bookings')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(adminList.body.bookings.totalResults).toBe(1);
  });

  test('replays booking creation with the same Idempotency-Key', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const body = { tour: tour._id.toHexString(), departureDate: '2027-02-01', partySize: 2 };

    const first = await request(app)
      .post('/v1/bookings')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'booking-key-0001')
      .send(body)
      .expect(httpStatus.CREATED);

    const second = await request(app)
      .post('/v1/bookings')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'booking-key-0001')
      .send(body)
      .expect(httpStatus.CREATED);

    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.booking.id).toBe(first.body.booking.id);
    expect(await Booking.countDocuments({ tour: tour._id })).toBe(1);
  });
});
