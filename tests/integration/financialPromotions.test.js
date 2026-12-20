const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const {
  Booking,
  DepositSchedule,
  GiftCard,
  LedgerEntry,
  Payment,
  PromoCode,
  PromoRedemption,
  Tour,
  User,
} = require('../../src/models');
const paymentService = require('../../src/services/payment.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const dateInput = (date) => date.toISOString().slice(0, 10);

const createTour = (overrides = {}) =>
  Tour.create({
    name: 'A financial workflow tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to exercise promotions, gift cards, and deposits.',
    startDates: [futureDate()],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
    ...overrides,
  });

const createPromo = (overrides = {}) =>
  request(app)
    .post('/v1/admin/promo-codes')
    .set('Authorization', `Bearer ${adminAccessToken}`)
    .send({
      code: 'SAVE10',
      discountType: 'percentage',
      value: 10,
      currency: 'USD',
      ...overrides,
    });

const createGiftCard = (overrides = {}) =>
  request(app)
    .post('/v1/admin/gift-cards')
    .set('Authorization', `Bearer ${adminAccessToken}`)
    .send({
      amountMinor: 5000,
      currency: 'USD',
      recipientName: 'Tendai Traveller',
      ...overrides,
    });

const createBooking = (tour, body = {}) =>
  request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .send({
      tour: tour._id.toHexString(),
      departureDate: dateInput(tour.startDates[0]),
      partySize: 2,
      ...body,
    });

const settle = async (paymentId) => {
  const payment = await Payment.findById(paymentId);
  const adminUser = await User.findById(admin._id);
  return paymentService.markPaymentSucceeded(
    payment,
    { amountMinor: payment.amountMinor, amountReceivedMinor: payment.amountMinor },
    adminUser,
    'test:financial'
  );
};

describe('Promotions, gift cards, and deposit schedules', () => {
  let tour;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    tour = await createTour();
  });

  test('applies a promo, a gift card, and a deposit schedule across two payments', async () => {
    await createPromo().expect(httpStatus.CREATED);
    const giftCard = await createGiftCard().expect(httpStatus.CREATED);
    const giftCardCode = giftCard.body.giftCard.code;
    const balanceDueAt = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();

    const created = await createBooking(tour, {
      promoCode: 'SAVE10',
      giftCardCode,
      depositPercentage: 25,
      balanceDueAt,
    }).expect(httpStatus.CREATED);
    const bookingId = created.body.booking.id;
    expect(created.body.booking).toMatchObject({
      subtotalMinor: 20000,
      promoDiscountMinor: 2000,
      totalPriceMinor: 18000,
      giftCardCreditMinor: 5000,
      amountDueMinor: 13000,
      paidAmountMinor: 0,
    });

    const schedule = await DepositSchedule.findOne({ booking: bookingId });
    expect(schedule).toMatchObject({
      totalMinor: 13000,
      depositAmountMinor: 3250,
      balanceAmountMinor: 9750,
      depositPaidMinor: 0,
      status: 'pending_deposit',
    });
    expect(schedule.balanceDueAt.toISOString()).toBe(balanceDueAt);
    expect((await GiftCard.findById(giftCard.body.giftCard.id)).status).toBe('depleted');
    expect((await PromoCode.findOne({ code: 'SAVE10' })).usedCount).toBe(1);
    expect((await PromoRedemption.findOne({ booking: bookingId })).status).toBe('reserved');

    const depositPayment = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ booking: bookingId, provider: 'stripe' })
      .expect(httpStatus.CREATED);
    expect(depositPayment.body.payment).toMatchObject({
      amountMinor: 3250,
      purpose: 'deposit',
      schedule: schedule._id.toHexString(),
    });
    await settle(depositPayment.body.payment.id);
    expect(await Booking.findById(bookingId)).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'deposit_paid',
      paidAmountMinor: 3250,
      amountDueMinor: 13000,
    });
    expect(await DepositSchedule.findById(schedule._id)).toMatchObject({
      status: 'deposit_paid',
      depositPaidMinor: 3250,
      balancePaidMinor: 0,
    });
    expect((await PromoRedemption.findOne({ booking: bookingId })).status).toBe('applied');
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'promo_discount', amountMinor: 2000 })).toBe(1);

    const balancePayment = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ booking: bookingId, provider: 'stripe' })
      .expect(httpStatus.CREATED);
    expect(balancePayment.body.payment).toMatchObject({ amountMinor: 9750, purpose: 'balance' });
    await settle(balancePayment.body.payment.id);
    const paidBooking = await Booking.findById(bookingId);
    expect(paidBooking).toMatchObject({
      paymentStatus: 'paid',
      paidAmountMinor: 13000,
    });
    expect(paidBooking.fullyPaidAt).toBeTruthy();
    expect(await DepositSchedule.findById(schedule._id)).toMatchObject({
      status: 'completed',
      depositPaidMinor: 3250,
      balancePaidMinor: 9750,
    });
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'charge' })).toBe(2);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_issue', amountMinor: 5000 })).toBe(1);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_redeem', amountMinor: 5000 })).toBe(1);
  });

  test('releases a reserved promotion when an unpaid booking is cancelled', async () => {
    const promo = await createPromo({ usageLimit: 1 }).expect(httpStatus.CREATED);
    const first = await createBooking(tour, { promoCode: 'SAVE10' }).expect(httpStatus.CREATED);
    expect(await PromoCode.findById(promo.body.promoCode.id)).toMatchObject({ usedCount: 1 });
    await request(app)
      .post(`/v1/bookings/${first.body.booking.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'Changed plans' })
      .expect(httpStatus.OK);
    expect(await PromoRedemption.findOne({ booking: first.body.booking.id })).toMatchObject({ status: 'released' });
    expect(await PromoCode.findById(promo.body.promoCode.id)).toMatchObject({ usedCount: 0 });

    await createBooking(tour, { promoCode: 'SAVE10' }).expect(httpStatus.CREATED);
  });

  test('rejects an invalid promotion and exposes the schedule to the booking owner', async () => {
    await createPromo().expect(httpStatus.CREATED);
    const bad = await createBooking(tour, { promoCode: 'MISSING' }).expect(httpStatus.BAD_REQUEST);
    expect(bad.body.errorCode).toBe('PROMO_CODE_INVALID');
    expect(await Booking.countDocuments()).toBe(0);

    const created = await createBooking(tour, { depositPercentage: 20 }).expect(httpStatus.CREATED);
    const schedule = await request(app)
      .get(`/v1/bookings/${created.body.booking.id}/payment-schedule`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(schedule.body.schedule).toMatchObject({ depositPercentage: 20, status: 'pending_deposit' });

    await request(app)
      .post('/v1/admin/promo-codes')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ code: 'NOPE', discountType: 'fixed', value: 100, currency: 'USD' })
      .expect(httpStatus.FORBIDDEN);
  });

  test('settles a fully discounted booking without an external payment', async () => {
    await createPromo({ code: 'FREE100', value: 100 }).expect(httpStatus.CREATED);
    const created = await createBooking(tour, { promoCode: 'FREE100' }).expect(httpStatus.CREATED);
    expect(created.body.booking).toMatchObject({
      subtotalMinor: 20000,
      promoDiscountMinor: 20000,
      totalPriceMinor: 0,
      amountDueMinor: 0,
      paymentStatus: 'paid',
      status: 'confirmed',
    });
    expect((await PromoRedemption.findOne({ booking: created.body.booking.id })).status).toBe('applied');
    expect(
      await LedgerEntry.countDocuments({
        booking: created.body.booking.id,
        type: 'promo_discount',
        amountMinor: 20000,
      })
    ).toBe(1);
  });

  test('voids a gift card and rejects redemptions on mismatched currencies', async () => {
    const issued = await createGiftCard({ amountMinor: 1000 }).expect(httpStatus.CREATED);
    await request(app)
      .post(`/v1/admin/gift-cards/${issued.body.giftCard.id}/void`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Fraudulent issue' })
      .expect(httpStatus.OK);
    expect((await GiftCard.findById(issued.body.giftCard.id)).status).toBe('void');

    const zigCard = await createGiftCard({ currency: 'ZiG', amountMinor: 2000 }).expect(httpStatus.CREATED);
    const created = await createBooking(tour).expect(httpStatus.CREATED);
    const mismatch = await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/gift-cards`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ code: zigCard.body.giftCard.code })
      .expect(httpStatus.BAD_REQUEST);
    expect(mismatch.body.errorCode).toBe('GIFT_CARD_CURRENCY_MISMATCH');
  });
});
