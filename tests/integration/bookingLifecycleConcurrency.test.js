const request = require('supertest');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, Payment, Tour, TourDeparture } = require('../../src/models');
const { userOne, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken } = require('../fixtures/token.fixture');
const { deferred } = require('../utils/interleaving');
const bookingService = require('../../src/services/booking.service');
const paymentService = require('../../src/services/payment.service');
const { mockProvider } = require('../../src/services/payments');

jest.setTimeout(30000);
setupTestDB();

const owner = { id: userOne._id.toString(), role: 'user' };
const adminActor = { id: admin._id.toString(), role: 'admin' };

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const createTour = (overrides = {}) => {
  const startDates = overrides.startDates || [futureDate()];
  return Tour.create({
    name: 'Booking lifecycle concurrency tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to test concurrent booking lifecycle transitions.',
    startDates,
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
    ...overrides,
  });
};

const createPendingBooking = async (partySize = 2) => {
  await insertUsers([userOne, admin]);
  const tour = await createTour();
  const departureDate = tour.startDates[0].toISOString().slice(0, 10);
  const response = await request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .send({ tour: tour._id.toHexString(), departureDate, partySize })
    .expect(201);
  return { tour, bookingId: response.body.booking.id, partySize };
};

const createPaymentForBooking = async (bookingId) => {
  const result = await paymentService.createPayment(owner, { booking: bookingId, provider: 'stripe' }, 'booking-race-test');
  return Payment.findById(result.payment._id);
};

const paymentSuccessDetails = (payment, providerChargeId) => ({
  amountMinor: payment.amountMinor,
  amountReceivedMinor: payment.amountMinor,
  currency: payment.currency,
  providerStatus: 'succeeded',
  providerPaymentId: payment.providerPaymentId,
  providerChargeId,
});

const settle = (promise) =>
  promise.then(
    (value) => ({ status: 'fulfilled', value }),
    (reason) => ({ status: 'rejected', reason })
  );

const pauseClaims = (statuses, participants = 2) => {
  const gate = deferred();
  const original = Booking.findOneAndUpdate;
  let waiting = 0;
  let released = false;
  let reached;
  const reachedClaims = new Promise((resolve) => {
    reached = resolve;
  });

  const spy = jest.spyOn(Booking, 'findOneAndUpdate').mockImplementation(function mockClaim(filter, update, options) {
    const nextStatus = update && update.$set && update.$set.status;
    if (!released && statuses.includes(nextStatus)) {
      waiting += 1;
      if (waiting === participants) {
        released = true;
        reached();
        gate.resolve();
      }
      if (waiting <= participants) {
        return gate.promise.then(() => original.call(this, filter, update, options));
      }
    }
    return original.call(this, filter, update, options);
  });

  return { spy, reachedClaims, waitingCount: () => waiting };
};

const departureFor = (tour) => TourDeparture.findOne({ tour: tour._id });

beforeEach(() => {
  mockProvider.reset();
});

describe('atomic booking lifecycle transitions', () => {
  test('concurrent cancellations cannot release capacity twice', async () => {
    const { tour, bookingId } = await createPendingBooking();
    const claims = pauseClaims(['cancelled']);

    const results = await Promise.all([
      settle(bookingService.cancelBooking(owner, bookingId, 'first cancel', 'race:cancel-1')),
      settle(bookingService.cancelBooking(owner, bookingId, 'second cancel', 'race:cancel-2')),
    ]);
    claims.spy.mockRestore();

    expect(claims.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.errorCode).toBe('BOOKING_INVALID_TRANSITION');

    const booking = await Booking.findById(bookingId).lean();
    const departure = await departureFor(tour).lean();
    expect(booking.status).toBe('cancelled');
    expect(booking.capacityReleasedAt).toBeTruthy();
    expect(departure.remaining).toBe(departure.capacity);
    expect((await bookingService.checkCapacityInvariants()).ok).toBe(true);
  });

  test('concurrent confirm and cancel leave one coherent state', async () => {
    const { tour, bookingId, partySize } = await createPendingBooking();
    const claims = pauseClaims(['confirmed', 'cancelled']);

    const [cancelResult, confirmResult] = await Promise.all([
      settle(bookingService.cancelBooking(owner, bookingId, 'race cancel', 'race:cancel-confirm')),
      settle(bookingService.confirmBooking(adminActor, bookingId, 'race:cancel-confirm')),
    ]);
    claims.spy.mockRestore();

    expect(claims.waitingCount()).toBe(2);
    const booking = await Booking.findById(bookingId).lean();
    const departure = await departureFor(tour).lean();
    const state = {
      status: booking.status,
      capacityReleasedAt: Boolean(booking.capacityReleasedAt),
      remaining: departure.remaining,
      capacity: departure.capacity,
      cancelStatus: cancelResult.status,
      confirmStatus: confirmResult.status,
    };
    expect(state).toMatchObject(
      booking.status === 'cancelled'
        ? {
            status: 'cancelled',
            capacityReleasedAt: true,
            remaining: departure.capacity,
            capacity: departure.capacity,
            cancelStatus: 'fulfilled',
          }
        : {
            status: 'confirmed',
            capacityReleasedAt: false,
            remaining: departure.capacity - partySize,
            capacity: departure.capacity,
            cancelStatus: 'rejected',
            confirmStatus: 'fulfilled',
          }
    );
    expect(departure.remaining).toBeLessThanOrEqual(departure.capacity);
    expect((await bookingService.checkCapacityInvariants()).ok).toBe(true);
  });

  test('concurrent cancel and completed transition are mutually exclusive', async () => {
    const { tour, bookingId, partySize } = await createPendingBooking();
    await bookingService.confirmBooking(adminActor, bookingId, 'race:setup-confirm');
    const claims = pauseClaims(['cancelled', 'completed']);

    const [cancelResult, completeResult] = await Promise.all([
      settle(bookingService.cancelBooking(owner, bookingId, 'race cancel', 'race:complete-cancel')),
      settle(bookingService.completeBooking(adminActor, bookingId, 'race:complete-cancel')),
    ]);
    claims.spy.mockRestore();

    expect(claims.waitingCount()).toBe(2);
    expect([cancelResult, completeResult].filter((result) => result.status === 'fulfilled')).toHaveLength(1);

    const booking = await Booking.findById(bookingId).lean();
    const departure = await departureFor(tour).lean();
    const state = {
      status: booking.status,
      capacityReleasedAt: Boolean(booking.capacityReleasedAt),
      remaining: departure.remaining,
      capacity: departure.capacity,
      cancelStatus: cancelResult.status,
      completeStatus: completeResult.status,
      cancelError: cancelResult.status === 'rejected' ? cancelResult.reason.errorCode : null,
      completeError: completeResult.status === 'rejected' ? completeResult.reason.errorCode : null,
    };
    expect(state).toMatchObject(
      booking.status === 'cancelled'
        ? {
            status: 'cancelled',
            capacityReleasedAt: true,
            remaining: departure.capacity,
            capacity: departure.capacity,
            cancelStatus: 'fulfilled',
            completeStatus: 'rejected',
            completeError: 'BOOKING_INVALID_TRANSITION',
          }
        : {
            status: 'completed',
            capacityReleasedAt: false,
            remaining: departure.capacity - partySize,
            capacity: departure.capacity,
            cancelStatus: 'rejected',
            completeStatus: 'fulfilled',
            cancelError: 'BOOKING_INVALID_TRANSITION',
          }
    );
    expect((await bookingService.checkCapacityInvariants()).ok).toBe(true);
  });

  test('cancel and payment success cannot produce a confirmed booking with released capacity', async () => {
    const { tour, bookingId, partySize } = await createPendingBooking();
    const payment = await createPaymentForBooking(bookingId);
    const claims = pauseClaims(['confirmed', 'cancelled']);

    const [cancelResult, paymentResult] = await Promise.all([
      settle(bookingService.cancelBooking(owner, bookingId, 'race payment', 'race:payment-success')),
      settle(
        paymentService.markPaymentSucceeded(
          payment,
          paymentSuccessDetails(payment, 'ch_race_payment_cancel'),
          owner,
          'race:payment-success'
        )
      ),
    ]);
    claims.spy.mockRestore();

    expect(claims.waitingCount()).toBe(2);
    expect(paymentResult.status).toBe('fulfilled');
    const booking = await Booking.findById(bookingId).lean();
    const departure = await departureFor(tour).lean();
    const state = {
      status: booking.status,
      capacityReleasedAt: Boolean(booking.capacityReleasedAt),
      remaining: departure.remaining,
      capacity: departure.capacity,
      paymentSettled: ['paid', 'partially_refunded', 'refunded'].includes(booking.paymentStatus),
      refundOwed: booking.refundAmountMinor > 0,
      cancelStatus: cancelResult.status,
    };
    expect(state).toMatchObject(
      booking.status === 'confirmed'
        ? {
            status: 'confirmed',
            capacityReleasedAt: false,
            remaining: departure.capacity - partySize,
            capacity: departure.capacity,
            paymentSettled: true,
            refundOwed: false,
            cancelStatus: 'rejected',
          }
        : {
            status: 'cancelled',
            capacityReleasedAt: true,
            remaining: departure.capacity,
            capacity: departure.capacity,
            paymentSettled: true,
            refundOwed: true,
            cancelStatus: 'fulfilled',
          }
    );
    expect(departure.remaining).toBeLessThanOrEqual(departure.capacity);
    expect((await bookingService.checkCapacityInvariants()).ok).toBe(true);
  });

  test('hold expiry cannot cancel a booking once the provider payment is recorded as succeeded', async () => {
    const { tour, bookingId } = await createPendingBooking();
    const payment = await createPaymentForBooking(bookingId);
    await Booking.updateOne({ _id: bookingId }, { $set: { holdExpiresAt: new Date(Date.now() - 60 * 1000) } });

    const reached = deferred();
    const release = deferred();
    const original = Booking.findOneAndUpdate;
    let waiting = true;
    const spy = jest
      .spyOn(Booking, 'findOneAndUpdate')
      .mockImplementation(function pausePaymentConfirm(filter, update, options) {
        if (waiting && update && update.$set && update.$set.status === 'confirmed' && filter.status === 'pending') {
          waiting = false;
          reached.resolve();
          return release.promise.then(() => original.call(this, filter, update, options));
        }
        return original.call(this, filter, update, options);
      });

    const paymentRun = settle(
      paymentService.markPaymentSucceeded(
        payment,
        paymentSuccessDetails(payment, 'ch_race_expiry'),
        owner,
        'race:expire-payment'
      )
    );
    await reached.promise;
    const expired = await bookingService.expireHolds();
    release.resolve();
    const paymentResult = await paymentRun;
    spy.mockRestore();

    expect(expired).toBe(0);
    expect(paymentResult.status).toBe('fulfilled');
    const booking = await Booking.findById(bookingId).lean();
    const departure = await departureFor(tour).lean();
    expect(booking.status).toBe('confirmed');
    expect(booking.paymentStatus).toBe('paid');
    expect(booking.capacityReleasedAt).toBeNull();
    expect(departure.remaining).toBe(departure.capacity - booking.partySize);
    expect((await bookingService.checkCapacityInvariants()).ok).toBe(true);
  });

  test('a booking-create failure rolls back the capacity reservation', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const departureDate = tour.startDates[0].toISOString().slice(0, 10);
    const createSpy = jest.spyOn(Booking, 'create').mockRejectedValueOnce(new Error('simulated booking write failure'));

    await expect(
      bookingService.createBooking(owner, { tour: tour._id, departureDate, partySize: 2 }, 'race:create-failure')
    ).rejects.toThrow('simulated booking write failure');
    createSpy.mockRestore();

    const departure = await departureFor(tour).lean();
    expect(departure.remaining).toBe(departure.capacity);
    expect(await Booking.countDocuments({ tour: tour._id })).toBe(0);
    expect((await bookingService.checkCapacityInvariants()).ok).toBe(true);
  });

  test('capacity invariant report identifies drift from active bookings', async () => {
    const { tour, bookingId, partySize } = await createPendingBooking();
    expect(await bookingService.checkCapacityInvariants()).toMatchObject({ ok: true, departuresChecked: 1 });

    await TourDeparture.updateOne({ tour: tour._id }, { $inc: { remaining: partySize } });
    const report = await bookingService.checkCapacityInvariants();

    expect(report.ok).toBe(false);
    expect(report.discrepancies[0]).toMatchObject({
      tour: tour._id,
      capacity: 4,
      remaining: 4,
      reserved: partySize,
      expectedRemaining: 2,
    });
    await Booking.deleteOne({ _id: bookingId });
  });
});
