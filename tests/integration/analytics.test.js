const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction, Booking, Destination, LedgerEntry, Payment, Payout, Refund, Tour } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const RANGE = { from: '2026-01-01T00:00:00.000Z', to: '2026-02-01T00:00:00.000Z' };
const JANUARY = new Date('2026-01-15T12:00:00.000Z');

const createdAt = (model, id, date) => model.collection.updateOne({ _id: id }, { $set: { createdAt: date } });

const createAttributionFixture = async () => {
  const destination = await Destination.create({
    name: 'Victoria Falls',
    summary: 'Mosi-oa-Tunya',
    location: { type: 'Point', coordinates: [25.85, -17.92] },
  });
  const attraction = await Attraction.create({
    attractionName: 'Victoria Falls',
    destination: destination._id,
    location: { type: 'Point', coordinates: [25.85, -17.92] },
  });
  const tour = await Tour.create({
    name: 'Victoria Falls Tour',
    duration: 2,
    maxGroupSize: 5,
    difficulty: 'easy',
    price: 100,
    description: 'A waterfall tour used for analytics tests.',
    startDates: [new Date('2026-03-01')],
    attraction: attraction._id,
    currency: 'USD',
  });
  return { destination, attraction, tour };
};

const createBooking = async (tour, overrides = {}) => {
  const booking = await Booking.create({
    user: userOne._id,
    tour: tour._id,
    departureDate: new Date('2026-03-01'),
    partySize: 1,
    unitPriceMinor: 10000,
    totalPriceMinor: 10000,
    currency: 'USD',
    status: 'pending',
    paymentStatus: 'unpaid',
    holdExpiresAt: null,
    cancellationPolicy: { freeCancellationHours: 48, refundPercentage: 100 },
    ...overrides,
  });
  await createdAt(Booking, booking._id, overrides.createdAt || JANUARY);
  return booking;
};

const createPayment = async (booking, overrides = {}) => {
  const receivedAmountMinor = overrides.receivedAmountMinor === undefined ? 10000 : overrides.receivedAmountMinor;
  return Payment.create({
    reference: `PAY-${booking._id}`,
    booking: booking._id,
    user: userOne._id,
    provider: 'stripe',
    currency: 'USD',
    amountMinor: 10000,
    receivedAmountMinor,
    refundedAmountMinor: 0,
    status: 'succeeded',
    active: false,
    paidAt: JANUARY,
    ...overrides,
  });
};

const createLedgerEntry = async (overrides) => {
  const entry = await LedgerEntry.create({
    dedupeKey: overrides.dedupeKey,
    type: overrides.type,
    direction: overrides.direction,
    account: overrides.account || 'platform_cash',
    amountMinor: overrides.amountMinor,
    currency: overrides.currency || 'USD',
    booking: overrides.booking || null,
    payment: overrides.payment || null,
    refund: overrides.refund || null,
    payout: overrides.payout || null,
  });
  await createdAt(LedgerEntry, entry._id, overrides.createdAt || JANUARY);
  return entry;
};

describe('Analytics foundations', () => {
  beforeEach(async () => {
    await insertUsers([admin, userOne]);
  });

  test('aggregates revenue, refunds, payouts, and adjustments by period and currency', async () => {
    const sequence = [
      { dedupeKey: 'analytics:charge:usd', type: 'charge', direction: 'in', amountMinor: 10000 },
      { dedupeKey: 'analytics:refund:usd', type: 'refund', direction: 'out', amountMinor: 2000 },
      { dedupeKey: 'analytics:payout:usd', type: 'payout', direction: 'out', amountMinor: 3000 },
      {
        dedupeKey: 'analytics:adjustment-in:usd',
        type: 'adjustment',
        direction: 'in',
        amountMinor: 500,
      },
      {
        dedupeKey: 'analytics:adjustment-out:usd',
        type: 'adjustment',
        direction: 'out',
        amountMinor: 100,
      },
      {
        dedupeKey: 'analytics:charge:zig',
        type: 'charge',
        direction: 'in',
        amountMinor: 5000,
        currency: 'ZiG',
      },
    ];
    await Promise.all(sequence.map(createLedgerEntry));

    const res = await request(app)
      .get('/v1/admin/analytics/revenue')
      .query({ ...RANGE, granularity: 'month' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const usd = res.body.currencies.find((currency) => currency.currency === 'USD');
    expect(usd.points).toHaveLength(1);
    expect(usd.points[0]).toMatchObject({
      grossMinor: 10000,
      refundsMinor: 2000,
      adjustmentsInMinor: 500,
      adjustmentsOutMinor: 100,
      payoutsMinor: 3000,
      revenueMinor: 8400,
      netCashMinor: 5400,
    });
    expect(usd.totals).toMatchObject({ revenueMinor: 8400, netCashMinor: 5400 });
    expect(res.body.currencies.find((currency) => currency.currency === 'ZiG').totals.grossMinor).toBe(5000);

    const filtered = await request(app)
      .get('/v1/admin/analytics/revenue')
      .query({ ...RANGE, currency: 'USD' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(filtered.body.currencies.map((currency) => currency.currency)).toEqual(['USD']);
  });

  test('ranks tours and destinations by net collected revenue', async () => {
    const { destination, tour } = await createAttributionFixture();
    const booking = await createBooking(tour, {
      status: 'confirmed',
      paymentStatus: 'partially_refunded',
      paidAt: JANUARY,
      confirmedAt: JANUARY,
    });
    await createPayment(booking, {
      receivedAmountMinor: 10000,
      refundedAmountMinor: 2000,
      status: 'partially_refunded',
    });

    const tours = await request(app)
      .get('/v1/admin/analytics/top-tours')
      .query({ ...RANGE, currency: 'USD', limit: 5 })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(tours.body.results[0]).toMatchObject({
      tour: { id: tour._id.toHexString(), name: tour.name },
      destination: { id: destination._id.toHexString(), name: destination.name },
      currency: 'USD',
      revenueMinor: 8000,
      paymentCount: 1,
      bookingCount: 1,
    });

    const destinations = await request(app)
      .get('/v1/admin/analytics/top-destinations')
      .query({ ...RANGE, currency: 'USD' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(destinations.body.results[0]).toMatchObject({
      destination: { id: destination._id.toHexString(), name: destination.name },
      currency: 'USD',
      revenueMinor: 8000,
      paymentCount: 1,
      bookingCount: 1,
      tourCount: 1,
    });
  });

  test('reports booking conversion stages and rates', async () => {
    const { tour } = await createAttributionFixture();
    await createBooking(tour, {
      status: 'completed',
      paymentStatus: 'paid',
      paidAt: JANUARY,
      confirmedAt: JANUARY,
      completedAt: JANUARY,
    });
    await createBooking(tour, {
      status: 'confirmed',
      paymentStatus: 'paid',
      paidAt: JANUARY,
      confirmedAt: JANUARY,
    });
    await createBooking(tour);
    await createBooking(tour, {
      status: 'cancelled',
      paymentStatus: 'refunded',
      paidAt: JANUARY,
      cancelledAt: JANUARY,
    });

    const res = await request(app)
      .get('/v1/admin/analytics/conversion')
      .query(RANGE)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.counts).toEqual({ created: 4, paid: 3, confirmed: 2, completed: 1, cancelled: 1 });
    expect(res.body.rates).toEqual({
      createdToPaid: 0.75,
      createdToConfirmed: 0.5,
      createdToCompleted: 0.25,
      paidToConfirmed: 0.6667,
      paidToCompleted: 0.3333,
      cancellation: 0.25,
    });
  });

  test('computes cancellation and refund rates against gross charges', async () => {
    const { tour } = await createAttributionFixture();
    const cancelled = await createBooking(tour, {
      status: 'cancelled',
      paymentStatus: 'refunded',
      paidAt: JANUARY,
      cancelledAt: JANUARY,
    });
    await createBooking(tour, {
      status: 'confirmed',
      paymentStatus: 'paid',
      paidAt: JANUARY,
      confirmedAt: JANUARY,
    });
    const payment = await createPayment(cancelled);
    await Refund.create({
      reference: `REF-${cancelled._id}`,
      payment: payment._id,
      booking: cancelled._id,
      user: userOne._id,
      provider: 'stripe',
      currency: 'USD',
      amountMinor: 1500,
      status: 'succeeded',
      processedAt: JANUARY,
    });
    await createLedgerEntry({
      dedupeKey: 'analytics:cancellation:charge',
      type: 'charge',
      direction: 'in',
      amountMinor: 5000,
    });

    const res = await request(app)
      .get('/v1/admin/analytics/cancellations')
      .query({ ...RANGE, currency: 'USD' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.cancellations).toEqual([
      expect.objectContaining({
        currency: 'USD',
        totalBookings: 2,
        cancelledBookings: 1,
        cancellationRate: 0.5,
      }),
    ]);
    expect(res.body.refunds).toEqual([
      {
        currency: 'USD',
        count: 1,
        amountMinor: 1500,
        grossChargesMinor: 5000,
        refundRate: 0.3,
      },
    ]);
  });

  test('reports paid guide earnings by recipient and currency', async () => {
    await Payout.create([
      {
        reference: 'PO-ANALYTICS-1',
        recipient: userOne._id,
        provider: 'manual',
        amountMinor: 3000,
        currency: 'USD',
        status: 'paid',
        processedAt: JANUARY,
      },
      {
        reference: 'PO-ANALYTICS-2',
        recipient: userOne._id,
        provider: 'manual',
        amountMinor: 2000,
        currency: 'USD',
        status: 'paid',
        processedAt: JANUARY,
      },
      {
        reference: 'PO-ANALYTICS-3',
        recipient: userOne._id,
        provider: 'manual',
        amountMinor: 1000,
        currency: 'USD',
        status: 'pending',
      },
      {
        reference: 'PO-ANALYTICS-4',
        recipient: userOne._id,
        provider: 'manual',
        amountMinor: 5000,
        currency: 'ZiG',
        status: 'paid',
        processedAt: JANUARY,
      },
    ]);

    const res = await request(app)
      .get('/v1/admin/analytics/guide-earnings')
      .query({ ...RANGE, currency: 'USD' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({
      recipient: { id: userOne._id.toHexString(), username: userOne.username },
      currency: 'USD',
      paidEarningsMinor: 5000,
      payoutCount: 2,
    });
    expect(res.body.totals).toEqual([{ currency: 'USD', paidEarningsMinor: 5000, payoutCount: 2 }]);
  });

  test('requires analytics permission and validates date ranges', async () => {
    await request(app)
      .get('/v1/admin/analytics/revenue')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);

    const reversed = await request(app)
      .get('/v1/admin/analytics/revenue')
      .query({ from: RANGE.to, to: RANGE.from })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(reversed.body.errorCode).toBe('INVALID_ANALYTICS_RANGE');

    const tooLong = await request(app)
      .get('/v1/admin/analytics/revenue')
      .query({ from: '2010-01-01', to: '2026-12-31' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(tooLong.body.errorCode).toBe('INVALID_ANALYTICS_RANGE');
  });
});
