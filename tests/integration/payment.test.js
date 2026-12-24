const request = require('supertest');
const httpStatus = require('http-status');
const stripe = require('stripe');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const {
  Booking,
  LedgerEntry,
  Payment,
  Payout,
  PayoutAccount,
  Refund,
  Tour,
  TourDeparture,
  WebhookEvent,
} = require('../../src/models');
const { userOne, userTwo, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken, adminAccessToken } = require('../fixtures/token.fixture');
const { mockProvider, paynowProvider } = require('../../src/services/payments');
const paymentService = require('../../src/services/payment.service');
const bookingService = require('../../src/services/booking.service');

setupTestDB();

let eventSequence = 0;
const nextEventId = () => {
  eventSequence += 1;
  return `evt_test_${Date.now()}_${eventSequence}`;
};

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const dateInput = (date) => date.toISOString().slice(0, 10);

const createTour = (overrides = {}) =>
  Tour.create({
    name: 'A payment test tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to exercise the payment domain.',
    startDates: [futureDate()],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
    ...overrides,
  });

const createBooking = (token, tour, partySize = 2) =>
  request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${token}`)
    .send({ tour: tour._id.toHexString(), departureDate: dateInput(tour.startDates[0]), partySize });

const createPayment = (token, bookingId, body = {}) =>
  request(app)
    .post('/v1/payments')
    .set('Authorization', `Bearer ${token}`)
    .send({ booking: bookingId, provider: 'stripe', ...body });

const stripeEvent = (payment, overrides = {}) => ({
  id: nextEventId(),
  object: 'event',
  type: 'payment_intent.succeeded',
  data: {
    object: {
      id: payment.providerPaymentId,
      object: 'payment_intent',
      amount: payment.amountMinor,
      amount_received: payment.amountMinor,
      currency: payment.currency.toLowerCase(),
      status: 'succeeded',
      latest_charge: 'ch_test_payment',
      metadata: { paymentId: (payment._id || payment.id).toString() },
      ...overrides,
    },
  },
});

const sendStripeEvent = (event, secret = config.payments.stripe.webhookSecret) => {
  const payload = JSON.stringify(event);
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return request(app)
    .post('/v1/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', signature)
    .send(payload);
};

const paynowWebhookBody = (payment, overrides = {}) => {
  const fields = {
    status: 'Paid',
    reference: payment.reference,
    paynowreference: payment.providerPaymentId,
    amount: (payment.amountMinor / 100).toFixed(2),
    pollurl: payment.pollUrl || 'https://mock.paynow.local/poll',
    ...overrides,
  };
  const values = [fields.status, fields.reference, fields.paynowreference, fields.amount, fields.pollurl];
  const hash = paynowProvider.signValues(values);
  return new URLSearchParams({ ...fields, hash }).toString();
};

const sendPaynowWebhook = (body) =>
  request(app).post('/v1/webhooks/paynow').set('Content-Type', 'application/x-www-form-urlencoded').send(body);

const payBooking = async (token, tour, partySize = 2) => {
  const booking = await createBooking(token, tour, partySize).expect(httpStatus.CREATED);
  const payment = await createPayment(token, booking.body.booking.id).expect(httpStatus.CREATED);
  await sendStripeEvent(stripeEvent(payment.body.payment)).expect(httpStatus.OK);
  return {
    booking: booking.body.booking,
    payment: await Payment.findById(payment.body.payment.id),
  };
};

describe('Payment routes', () => {
  beforeEach(() => {
    mockProvider.reset();
  });

  test('creates a Stripe payment for an owned booking and marks the booking as requiring payment', async () => {
    await insertUsers([userOne, userTwo]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);

    const res = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);

    expect(res.body.payment).toMatchObject({
      provider: 'stripe',
      method: 'card',
      currency: 'USD',
      amountMinor: 20000,
      status: 'requires_payment',
      active: true,
    });
    expect(res.body.payment.providerPaymentId).toMatch(/^mock_pi_/);
    expect(res.body.clientSecret).toMatch(/^mock_pi_/);

    const savedBooking = await Booking.findById(booking.body.booking.id);
    expect(savedBooking.paymentStatus).toBe('requires_payment');
    expect(savedBooking.latestPayment.toString()).toBe(res.body.payment.id);
    expect(savedBooking.holdExpiresAt.getTime()).toBeGreaterThan(Date.now());

    await request(app)
      .get(`/v1/payments/${res.body.payment.id}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.FORBIDDEN);

    await request(app)
      .get(`/v1/payments/${res.body.payment.id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
  });

  test('replays payment creation for the same Idempotency-Key', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const body = { booking: booking.body.booking.id, provider: 'stripe' };

    const first = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'payment-key-0001')
      .send(body)
      .expect(httpStatus.CREATED);

    const second = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'payment-key-0001')
      .send(body)
      .expect(httpStatus.CREATED);

    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.payment.id).toBe(first.body.payment.id);
    expect(await Payment.countDocuments({ booking: booking.body.booking.id })).toBe(1);
  });

  test('rejects a second active payment for the same booking', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);

    const res = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CONFLICT);
    expect(res.body.errorCode).toBe('PAYMENT_ALREADY_ACTIVE');
  });

  test('rejects paying another user booking and unsupported currencies', async () => {
    await insertUsers([userOne, userTwo]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);

    const forbidden = await createPayment(userTwoAccessToken, booking.body.booking.id).expect(httpStatus.FORBIDDEN);
    expect(forbidden.body.errorCode).toBe('FORBIDDEN');

    const zigTour = await createTour({ name: 'A ZiG payment test tour', currency: 'ZiG', price: 250 });
    const zigBooking = await createBooking(userOneAccessToken, zigTour).expect(httpStatus.CREATED);
    const unsupported = await createPayment(userOneAccessToken, zigBooking.body.booking.id).expect(httpStatus.BAD_REQUEST);
    expect(unsupported.body.errorCode).toBe('PAYMENT_CURRENCY_UNSUPPORTED');
  });

  test('confirms a booking when Stripe reports a successful payment and does not double-credit on replay', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);
    const event = stripeEvent(payment);

    await sendStripeEvent(event).expect(httpStatus.OK);

    const paid = await Payment.findById(payment._id);
    expect(paid.status).toBe('succeeded');
    expect(paid.receivedAmountMinor).toBe(20000);
    expect(paid.active).toBe(false);

    const confirmed = await Booking.findById(booking.body.booking.id);
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.paymentStatus).toBe('paid');
    expect(confirmed.holdExpiresAt).toBeNull();

    expect(await LedgerEntry.countDocuments({ type: 'charge', payment: payment._id })).toBe(1);

    const replay = await sendStripeEvent(event).expect(httpStatus.OK);
    expect(replay.body.replay).toBe(true);
    expect(await LedgerEntry.countDocuments({ type: 'charge', payment: payment._id })).toBe(1);
    expect(await WebhookEvent.countDocuments({ provider: 'stripe', eventId: event.id })).toBe(1);

    const conflicting = {
      ...event,
      data: { object: { ...event.data.object, amount: 1 } },
    };
    const conflict = await sendStripeEvent(conflicting).expect(httpStatus.CONFLICT);
    expect(conflict.body.errorCode).toBe('PAYMENT_WEBHOOK_EVENT_CONFLICT');
  });

  test('marks a payment failed and its booking unpaid when the provider reports failure', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);

    const event = stripeEvent(payment, {
      status: 'requires_payment_method',
      last_payment_error: { code: 'card_declined', message: 'Your card was declined' },
    });
    await sendStripeEvent({ ...event, type: 'payment_intent.payment_failed' }).expect(httpStatus.OK);

    const failed = await Payment.findById(payment._id);
    expect(failed.status).toBe('failed');
    expect(failed.failureCode).toBe('card_declined');
    expect((await Booking.findById(booking.body.booking.id)).paymentStatus).toBe('failed');
    expect(await LedgerEntry.countDocuments({ payment: payment._id })).toBe(0);
  });

  test('cancels a payment from a provider cancellation webhook', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);

    const event = stripeEvent(payment, { status: 'canceled' });
    await sendStripeEvent({ ...event, type: 'payment_intent.canceled' }).expect(httpStatus.OK);

    expect((await Payment.findById(payment._id)).status).toBe('cancelled');
    expect((await Booking.findById(booking.body.booking.id)).paymentStatus).toBe('unpaid');
  });

  test('records a refund initiated in the Stripe dashboard from charge.refunded', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    const { payment } = await payBooking(userOneAccessToken, tour);

    const event = {
      id: nextEventId(),
      object: 'event',
      type: 'charge.refunded',
      data: {
        object: {
          id: payment.providerChargeId,
          object: 'charge',
          payment_intent: payment.providerPaymentId,
          amount_refunded: 5000,
          refunds: {
            data: [{ id: 're_external_1', amount: 5000, currency: 'usd', status: 'succeeded' }],
          },
        },
      },
    };
    await sendStripeEvent(event).expect(httpStatus.OK);

    const saved = await Payment.findById(payment.id);
    expect(saved.status).toBe('partially_refunded');
    expect(saved.refundedAmountMinor).toBe(5000);
    const refund = await Refund.findOne({ payment: payment.id });
    expect(refund).toMatchObject({ status: 'succeeded', amountMinor: 5000, providerRefundId: 're_external_1' });
    expect(await LedgerEntry.countDocuments({ type: 'refund', payment: payment.id })).toBe(1);
  });

  test('acknowledges unknown Stripe event types without side effects', async () => {
    const event = { id: nextEventId(), object: 'event', type: 'customer.created', data: { object: {} } };
    const res = await sendStripeEvent(event).expect(httpStatus.OK);

    expect(res.body.replay).toBe(false);
    const stored = await WebhookEvent.findOne({ provider: 'stripe', eventId: event.id });
    expect(stored.status).toBe('ignored');
  });

  test('polls the provider with POST /payments/:id/sync', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);

    mockProvider.setPaymentStatus(payment, 'succeeded', {
      amountReceivedMinor: payment.amountMinor,
      providerChargeId: 'ch_synced',
    });

    const synced = await request(app)
      .post(`/v1/payments/${payment._id}/sync`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(synced.body.payment.status).toBe('succeeded');
    expect((await Booking.findById(booking.body.booking.id)).paymentStatus).toBe('paid');
  });

  test('rejects a webhook with an invalid Stripe signature and leaves the payment untouched', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);

    const res = await sendStripeEvent(stripeEvent(payment), 'wrong-webhook-secret').expect(httpStatus.BAD_REQUEST);
    expect(res.body.errorCode).toBe('PAYMENT_WEBHOOK_INVALID_SIGNATURE');

    expect((await Payment.findById(payment._id)).status).toBe('requires_payment');
  });

  test('rejects a provider amount that does not match the payment', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);

    const event = stripeEvent(payment, { amount: 1, amount_received: 1 });
    const res = await sendStripeEvent(event).expect(httpStatus.CONFLICT);
    expect(res.body.errorCode).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect((await Payment.findById(payment._id)).status).toBe('requires_payment');
  });

  test('captures a manual-capture Stripe payment as an admin', async () => {
    await insertUsers([userOne, admin]);
    const originalCaptureMethod = config.payments.stripe.captureMethod;
    config.payments.stripe.captureMethod = 'manual';
    try {
      const tour = await createTour();
      const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
      const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
      expect(created.body.payment.status).toBe('requires_payment');

      const payment = await Payment.findById(created.body.payment.id);
      const event = stripeEvent(payment, {
        type: 'payment_intent.amount_capturable_updated',
        status: 'requires_capture',
        amount_capturable: payment.amountMinor,
      });
      await sendStripeEvent({ ...event, type: 'payment_intent.amount_capturable_updated' }).expect(httpStatus.OK);
      expect((await Payment.findById(payment._id)).status).toBe('requires_capture');

      await request(app)
        .post(`/v1/payments/${created.body.payment.id}/capture`)
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.FORBIDDEN);

      const captured = await request(app)
        .post(`/v1/payments/${created.body.payment.id}/capture`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);

      expect(captured.body.payment.status).toBe('succeeded');
      expect((await Booking.findById(booking.body.booking.id)).paymentStatus).toBe('paid');
    } finally {
      config.payments.stripe.captureMethod = originalCaptureMethod;
    }
  });

  test('supports partial and full refunds with an operator-visible ledger', async () => {
    await insertUsers([userOne, userTwo, admin]);
    const tour = await createTour();
    const { payment } = await payBooking(userOneAccessToken, tour);

    await request(app)
      .post(`/v1/payments/${payment.id}/refund`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ amountMinor: 5000 })
      .expect(httpStatus.FORBIDDEN);

    const first = await request(app)
      .post(`/v1/payments/${payment.id}/refund`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ amountMinor: 5000, reason: 'Goodwill' })
      .expect(httpStatus.CREATED);

    expect(first.body.refund).toMatchObject({ status: 'succeeded', amountMinor: 5000 });
    let saved = await Payment.findById(payment.id);
    expect(saved.status).toBe('partially_refunded');
    expect(saved.refundedAmountMinor).toBe(5000);

    const tooMuch = await request(app)
      .post(`/v1/payments/${payment.id}/refund`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ amountMinor: 20000 })
      .expect(httpStatus.CONFLICT);
    expect(tooMuch.body.errorCode).toBe('REFUND_EXCEEDS_PAYMENT');

    await request(app)
      .post(`/v1/payments/${payment.id}/refund`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ amountMinor: 15000 })
      .expect(httpStatus.CREATED);

    saved = await Payment.findById(payment.id);
    expect(saved.status).toBe('refunded');
    expect(saved.refundedAmountMinor).toBe(20000);

    const ledger = await request(app)
      .get('/v1/payments/ledger')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(ledger.body.ledger.results[0].createdAt).toBeTruthy();
    expect(ledger.body.ledger.totals).toEqual([
      expect.objectContaining({ currency: 'USD', chargesMinor: 20000, refundsMinor: 20000, netMinor: 0 }),
    ]);
    expect(await LedgerEntry.countDocuments({ type: 'refund' })).toBe(2);
    expect(await Refund.countDocuments({ payment: payment.id, status: 'succeeded' })).toBe(2);

    await request(app)
      .get('/v1/payments/ledger')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });

  test('applies the cancellation policy refund when a paid booking is cancelled', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const { booking, payment } = await payBooking(userOneAccessToken, tour);

    const cancelled = await request(app)
      .post(`/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'Plans changed' })
      .expect(httpStatus.OK);

    expect(cancelled.body.booking.status).toBe('cancelled');
    expect(cancelled.body.booking.refundStatus).toBe('refunded');

    const refundedPayment = await Payment.findById(payment.id);
    expect(refundedPayment.status).toBe('refunded');
    expect(refundedPayment.refundedAmountMinor).toBe(20000);
  });

  test('does not refund a cancellation inside the free-cancellation window', async () => {
    await insertUsers([userOne]);
    const tour = await createTour({ startDates: [futureDate(1)] });
    const { booking, payment } = await payBooking(userOneAccessToken, tour);

    const cancelled = await request(app)
      .post(`/v1/bookings/${booking.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'Too late' })
      .expect(httpStatus.OK);

    expect(cancelled.body.booking.refundStatus).toBe('none');
    expect(cancelled.body.booking.refundAmountMinor).toBe(0);
    expect((await Payment.findById(payment.id)).status).toBe('succeeded');
    expect(await Refund.countDocuments({ payment: payment.id })).toBe(0);
  });

  test('completes a Paynow payment from a hash-verified webhook and ignores replays', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id, {
      provider: 'paynow',
      method: 'ecocash',
      phone: '+263771234567',
    }).expect(httpStatus.CREATED);

    expect(created.body.payment.status).toBe('requires_action');
    expect(created.body.payment.redirectUrl).toBeNull();
    expect(created.body.payment.instructions).toContain('Approve');

    const payment = await Payment.findById(created.body.payment.id);
    const body = paynowWebhookBody(payment);

    const accepted = await sendPaynowWebhook(body).expect(httpStatus.OK);
    expect(accepted.text).toBe('OK');

    const paid = await Payment.findById(payment._id);
    expect(paid.status).toBe('succeeded');
    expect((await Booking.findById(booking.body.booking.id)).paymentStatus).toBe('paid');

    await sendPaynowWebhook(body).expect(httpStatus.OK);
    expect(await WebhookEvent.countDocuments({ provider: 'paynow' })).toBe(1);
    expect(await LedgerEntry.countDocuments({ type: 'charge', payment: payment._id })).toBe(1);
  });

  test('routes Paynow web checkout and express mobile methods correctly', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);

    const web = await createPayment(userOneAccessToken, booking.body.booking.id, {
      provider: 'paynow',
      method: 'paynow',
    }).expect(httpStatus.CREATED);
    expect(web.body.payment.redirectUrl).toContain('mock.paynow.local');
    expect(web.body.payment.instructions).toBeNull();

    await request(app)
      .post(`/v1/payments/${web.body.payment.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    const onemoney = await createPayment(userOneAccessToken, booking.body.booking.id, {
      provider: 'paynow',
      method: 'onemoney',
      phone: '0771111111',
    }).expect(httpStatus.CREATED);
    expect(onemoney.body.payment.method).toBe('onemoney');
    expect(onemoney.body.payment.redirectUrl).toBeNull();
    expect(onemoney.body.payment.instructions).toContain('Approve');

    await request(app)
      .post(`/v1/payments/${onemoney.body.payment.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    const innbucks = await createPayment(userOneAccessToken, booking.body.booking.id, {
      provider: 'paynow',
      method: 'innbucks',
    }).expect(httpStatus.CREATED);
    expect(innbucks.body.payment.redirectUrl).toBeNull();
    expect(innbucks.body.payment.authorizationCode).toMatch(/^MOCKINN/);
    expect(innbucks.body.payment.authorizationExpires).toBeTruthy();

    await request(app)
      .post(`/v1/payments/${innbucks.body.payment.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    const noPhone = await createPayment(userOneAccessToken, booking.body.booking.id, {
      provider: 'paynow',
      method: 'ecocash',
    }).expect(httpStatus.BAD_REQUEST);
    expect(noPhone.body.errorCode).toBe('PAYMENT_PHONE_REQUIRED');
  });

  test('records a Paynow refund as pending and completes it manually', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id, {
      provider: 'paynow',
      method: 'paynow',
    }).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);
    await sendPaynowWebhook(paynowWebhookBody(payment)).expect(httpStatus.OK);

    const refund = await request(app)
      .post(`/v1/payments/${payment._id}/refund`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Customer request' })
      .expect(httpStatus.CREATED);

    expect(refund.body.refund).toMatchObject({ status: 'pending', manual: true, amountMinor: 20000 });
    expect((await Payment.findById(payment._id)).status).toBe('succeeded');

    const completed = await request(app)
      .post(`/v1/refunds/${refund.body.refund.id}/complete`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ evidenceReference: 'BANK-REF-123' })
      .expect(httpStatus.OK);

    expect(completed.body.refund).toMatchObject({
      status: 'succeeded',
      evidenceReference: 'BANK-REF-123',
    });
    expect((await Payment.findById(payment._id)).status).toBe('refunded');
    expect(await LedgerEntry.countDocuments({ type: 'refund', payment: payment._id })).toBe(1);
  });

  test('rejects an invalid Paynow webhook hash and an amount mismatch', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id, {
      provider: 'paynow',
      method: 'paynow',
    }).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);

    const invalidHash = 'status=Paid&reference=x&amount=200.00&hash=0000';
    const invalid = await sendPaynowWebhook(invalidHash).expect(httpStatus.BAD_REQUEST);
    expect(invalid.body.errorCode).toBe('PAYMENT_WEBHOOK_INVALID_SIGNATURE');
    expect((await Payment.findById(payment._id)).status).toBe('requires_action');

    const mismatch = await sendPaynowWebhook(paynowWebhookBody(payment, { amount: '1.00' })).expect(httpStatus.CONFLICT);
    expect(mismatch.body.errorCode).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect((await Payment.findById(payment._id)).status).toBe('requires_action');
  });

  test('creates, settles, and lists manual payouts against the ledger balance', async () => {
    await insertUsers([userOne, userTwo, admin]);
    const tour = await createTour();
    await payBooking(userOneAccessToken, tour);

    const insufficient = await request(app)
      .post('/v1/payouts')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ recipient: userOne._id.toHexString(), amountMinor: 50000, currency: 'USD', provider: 'manual' })
      .expect(httpStatus.CONFLICT);
    expect(insufficient.body.errorCode).toBe('PAYOUT_INSUFFICIENT_BALANCE');

    await request(app)
      .post('/v1/payouts')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ recipient: userOne._id.toHexString(), amountMinor: 5000, currency: 'USD', provider: 'manual' })
      .expect(httpStatus.FORBIDDEN);

    const created = await request(app)
      .post('/v1/payouts')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ recipient: userOne._id.toHexString(), amountMinor: 5000, currency: 'USD', provider: 'manual' })
      .expect(httpStatus.CREATED);

    expect(created.body.payout.status).toBe('pending');
    expect(await LedgerEntry.countDocuments({ type: 'payout' })).toBe(0);

    const ownerList = await request(app)
      .get('/v1/payouts')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(ownerList.body.payouts.totalResults).toBe(1);

    const paid = await request(app)
      .post(`/v1/payouts/${created.body.payout.id}/mark-paid`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reference: 'EcoCash transfer 123' })
      .expect(httpStatus.OK);

    expect(paid.body.payout.status).toBe('paid');
    expect(paid.body.payout.referenceNote).toBe('EcoCash transfer 123');
    expect(await LedgerEntry.countDocuments({ type: 'payout', payout: created.body.payout.id })).toBe(1);
    expect(await Payout.countDocuments({ status: 'paid' })).toBe(1);
  });

  test('fails a pending manual payout and accepts a list filter', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    await payBooking(userOneAccessToken, tour);

    const created = await request(app)
      .post('/v1/payouts')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ recipient: userOne._id.toHexString(), amountMinor: 5000, currency: 'USD', provider: 'manual' })
      .expect(httpStatus.CREATED);

    const failed = await request(app)
      .post(`/v1/payouts/${created.body.payout.id}/fail`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Recipient details invalid' })
      .expect(httpStatus.OK);

    expect(failed.body.payout.status).toBe('failed');
    expect(failed.body.payout.failureReason).toBe('Recipient details invalid');

    const list = await request(app)
      .get('/v1/payouts')
      .query({ status: 'failed', currency: 'USD' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(list.body.payouts.totalResults).toBe(1);
  });

  test('reverses the ledger when a Stripe Connect transfer later fails', async () => {
    await insertUsers([userOne, admin]);
    await PayoutAccount.create({
      user: userOne._id,
      provider: 'stripe_connect',
      providerAccountId: 'acct_test_123',
      status: 'active',
      onboardingComplete: true,
      payoutsEnabled: true,
      chargesEnabled: true,
      detailsSubmitted: true,
    });
    const tour = await createTour();
    await payBooking(userOneAccessToken, tour);

    const created = await request(app)
      .post('/v1/payouts')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({
        recipient: userOne._id.toHexString(),
        amountMinor: 5000,
        currency: 'USD',
        provider: 'stripe_connect',
        providerAccountId: 'acct_test_123',
      })
      .expect(httpStatus.CREATED);

    expect(created.body.payout.status).toBe('paid');
    expect(created.body.payout.providerTransferId).toMatch(/^mock_tr_/);
    expect(await LedgerEntry.countDocuments({ type: 'payout', payout: created.body.payout.id })).toBe(1);

    const event = {
      id: nextEventId(),
      object: 'event',
      type: 'transfer.failed',
      data: { object: { id: created.body.payout.providerTransferId, object: 'transfer' } },
    };
    await sendStripeEvent(event).expect(httpStatus.OK);

    const payout = await Payout.findById(created.body.payout.id);
    expect(payout.status).toBe('failed');
    expect(await LedgerEntry.countDocuments({ type: 'adjustment', payout: created.body.payout.id })).toBe(1);

    const ledger = await request(app)
      .get('/v1/payments/ledger')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(ledger.body.ledger.totals[0]).toMatchObject({
      chargesMinor: 20000,
      payoutsMinor: 5000,
      adjustmentsInMinor: 5000,
      netMinor: 20000,
    });
  });

  test('reconciles a stale in-flight payment with the provider', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
    const payment = await Payment.findById(created.body.payment.id);

    mockProvider.setPaymentStatus(payment, 'succeeded', {
      amountReceivedMinor: payment.amountMinor,
      providerChargeId: 'ch_reconciled',
    });

    const old = new Date(Date.now() - 60 * 60 * 1000);
    await Payment.collection.updateOne(
      { _id: payment._id },
      { $set: { createdAt: old, updatedAt: old, lastSyncedAt: old } }
    );

    const stats = await paymentService.reconcilePayments();
    expect(stats.payments).toBe(1);
    expect((await Payment.findById(payment._id)).status).toBe('succeeded');
    expect((await Booking.findById(booking.body.booking.id)).paymentStatus).toBe('paid');
  });

  test('hold expiry never cancels a booking that has been paid', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const { booking, payment } = await payBooking(userOneAccessToken, tour);
    expect(payment.status).toBe('succeeded');

    await Booking.updateOne(
      { _id: booking.id },
      { $set: { status: 'pending', holdExpiresAt: new Date(Date.now() - 60 * 1000) } }
    );
    const remainingBefore = (await TourDeparture.findOne({ tour: tour._id })).remaining;

    const expired = await bookingService.expireHolds();

    expect(expired).toBe(0);
    const saved = await Booking.findById(booking.id);
    expect(saved.status).toBe('pending');
    expect(saved.paymentStatus).toBe('paid');
    expect((await TourDeparture.findOne({ tour: tour._id })).remaining).toBe(remainingBefore);
  });

  test('cancels an in-flight payment and releases the booking for a new attempt', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const booking = await createBooking(userOneAccessToken, tour).expect(httpStatus.CREATED);
    const created = await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);

    const cancelled = await request(app)
      .post(`/v1/payments/${created.body.payment.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(cancelled.body.payment.status).toBe('cancelled');
    expect((await Booking.findById(booking.body.booking.id)).paymentStatus).toBe('unpaid');

    await createPayment(userOneAccessToken, booking.body.booking.id).expect(httpStatus.CREATED);
  });
});
