const request = require('supertest');
const stripe = require('stripe');
const mongoose = require('mongoose');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const {
  Booking,
  IdempotencyKey,
  LedgerEntry,
  Payment,
  PaymentDispute,
  Payout,
  PayoutAccount,
  Refund,
  Tour,
} = require('../../src/models');
const { userOne, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken } = require('../fixtures/token.fixture');
const paymentService = require('../../src/services/payment.service');
const payoutService = require('../../src/services/payout.service');
const ledgerService = require('../../src/services/ledger.service');
const { mockProvider } = require('../../src/services/payments');

jest.setTimeout(30000);
setupTestDB();

const owner = { id: userOne._id.toString(), role: 'user' };
const adminActor = { id: admin._id.toString(), role: 'admin' };

let eventSequence = 0;
const nextEventId = () => {
  eventSequence += 1;
  return `evt_fin3_${Date.now()}_${eventSequence}`;
};

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const createTour = () =>
  Tour.create({
    name: 'FIN-3 provider outcome tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to test provider failures, disputes, and late events.',
    startDates: [futureDate()],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
  });

const createBooking = async () => {
  await insertUsers([userOne, admin]);
  const tour = await createTour();
  const response = await request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .send({
      tour: tour._id.toHexString(),
      departureDate: tour.startDates[0].toISOString().slice(0, 10),
      partySize: 2,
    })
    .expect(201);
  return { tour, bookingId: response.body.booking.id };
};

const createPaymentForBooking = (bookingId, provider = 'stripe') =>
  paymentService.createPayment(owner, { booking: bookingId, provider }, 'fin3:payment');

const markStripePaymentSucceeded = (payment) =>
  paymentService.markPaymentSucceeded(
    payment,
    {
      amountMinor: payment.amountMinor,
      amountReceivedMinor: payment.amountMinor,
      currency: payment.currency,
      providerStatus: 'succeeded',
      providerPaymentId: payment.providerPaymentId,
      providerChargeId: `ch_fin3_${payment._id}`,
    },
    owner,
    'fin3:payment'
  );

const createPaidBooking = async () => {
  const { tour, bookingId } = await createBooking();
  const created = await createPaymentForBooking(bookingId);
  await markStripePaymentSucceeded(await Payment.findById(created.payment._id));
  return {
    tour,
    bookingId,
    payment: await Payment.findById(created.payment._id),
  };
};

const sendStripeEvent = (event) => {
  const payload = JSON.stringify(event);
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret: config.payments.stripe.webhookSecret,
  });
  return request(app)
    .post('/v1/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', signature)
    .send(payload);
};

const settled = (promise) =>
  promise.then(
    (value) => ({ status: 'fulfilled', value }),
    (reason) => ({ status: 'rejected', reason })
  );

const ageRecord = async (Model, id) => {
  const old = new Date(Date.now() - 60 * 60 * 1000);
  await Model.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $set: { createdAt: old, updatedAt: old, lastSyncedAt: old } }
  );
};

beforeEach(() => {
  mockProvider.reset();
});

describe('provider outcome and dispute handling', () => {
  test('a timed-out payment retry reuses the Payment and its provider idempotency key', async () => {
    const { bookingId } = await createBooking();
    const timeout = Object.assign(new Error('simulated timeout'), { code: 'ETIMEDOUT' });
    const original = mockProvider.createPayment;
    const spy = jest.spyOn(mockProvider, 'createPayment').mockImplementationOnce(async () => {
      throw timeout;
    });
    spy.mockImplementation(original);

    const first = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'fin3-payment-timeout-key')
      .send({ booking: bookingId, provider: 'stripe' })
      .expect(502);
    expect(first.body.errorCode).toBe('PAYMENT_PROVIDER_RECONCILIATION_REQUIRED');

    const payment = await Payment.findOne({ booking: bookingId });
    expect(payment).toMatchObject({
      status: 'requires_reconciliation',
      active: true,
      providerIdempotencyKey: `payment-intent:${payment._id}`,
    });
    const record = await IdempotencyKey.findOne({ key: 'fin3-payment-timeout-key' });
    expect(record.state).toBe('retryable');

    const differentBody = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'fin3-payment-timeout-key')
      .send({ booking: bookingId, provider: 'paynow' })
      .expect(409);
    expect(differentBody.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED');

    const retried = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'fin3-payment-timeout-key')
      .send({ booking: bookingId, provider: 'stripe' })
      .expect(201);
    expect(retried.body.payment.id).toBe(payment.id);
    expect(await Payment.countDocuments({ booking: bookingId })).toBe(1);

    const replayed = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .set('Idempotency-Key', 'fin3-payment-timeout-key')
      .send({ booking: bookingId, provider: 'stripe' })
      .expect(201);
    expect(replayed.headers['idempotent-replayed']).toBe('true');

    expect(spy).toHaveBeenCalledTimes(2);
    const firstAttempt = spy.mock.calls[0][0].payment;
    const secondAttempt = spy.mock.calls[1][0].payment;
    expect(secondAttempt._id.toString()).toBe(firstAttempt._id.toString());
    expect(secondAttempt.providerIdempotencyKey).toBe(firstAttempt.providerIdempotencyKey);
    expect(secondAttempt.providerIdempotencyKey).toBe(`payment-intent:${payment._id}`);
    expect((await Payment.findById(payment._id)).status).toBe('requires_payment');
  });

  test('reconciliation retries the same payment after a lost provider response', async () => {
    const { bookingId } = await createBooking();
    const original = mockProvider.createPayment;
    let calls = 0;
    jest.spyOn(mockProvider, 'createPayment').mockImplementation(async (args) => {
      calls += 1;
      const result = await original.call(mockProvider, args);
      if (calls === 1) {
        throw Object.assign(new Error('simulated lost response'), { code: 'PROVIDER_RESPONSE_LOST' });
      }
      return result;
    });

    await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ booking: bookingId, provider: 'stripe' })
      .expect(502);

    const payment = await Payment.findOne({ booking: bookingId });
    expect(payment.status).toBe('requires_reconciliation');
    await ageRecord(Payment, payment._id);

    const stats = await paymentService.reconcilePayments();
    expect(stats.payments).toBe(1);

    const saved = await Payment.findById(payment._id);
    expect(saved.status).toBe('requires_payment');
    expect(saved.providerPaymentId).toBe(`mock_pi_${payment._id}`);
    expect(saved.providerIdempotencyKey).toBe(`payment-intent:${payment._id}`);
    expect(calls).toBe(2);
  });

  test('reconciliation checks a cancelled payment for a later provider success', async () => {
    const { bookingId } = await createBooking();
    const created = await paymentService.createPayment(owner, { booking: bookingId, provider: 'stripe' }, 'fin3:cancel');
    const cancelled = await paymentService.cancelPayment(owner, created.payment._id, 'fin3:cancel');
    expect(cancelled.status).toBe('cancelled');

    mockProvider.setPaymentStatus(cancelled, 'succeeded', {
      amountReceivedMinor: cancelled.amountMinor,
      providerChargeId: 'ch_fin3_after_cancel',
    });
    await ageRecord(Payment, cancelled._id);

    const stats = await paymentService.reconcilePayments();
    expect(stats.payments).toBe(1);
    expect((await Payment.findById(cancelled._id)).status).toBe('succeeded');
    expect((await Booking.findById(bookingId)).status).toBe('confirmed');
  });

  test('reconciliation retries the same refund and keeps its reservation on an unknown outcome', async () => {
    const { payment } = await createPaidBooking();
    const original = mockProvider.refundPayment;
    let calls = 0;
    jest.spyOn(mockProvider, 'refundPayment').mockImplementation(async (args) => {
      calls += 1;
      const result = await original.call(mockProvider, args);
      if (calls === 1) throw Object.assign(new Error('simulated refund timeout'), { code: 'ETIMEDOUT' });
      return result;
    });

    const failedAttempt = await settled(
      paymentService.createRefund(adminActor, payment._id, { amountMinor: 5000, reason: 'Timeout retry' }, 'fin3:refund')
    );
    expect(failedAttempt.status).toBe('rejected');
    expect(failedAttempt.reason.errorCode).toBe('REFUND_PROVIDER_RECONCILIATION_REQUIRED');

    const refund = await Refund.findOne({ payment: payment._id });
    const reserved = await Payment.findById(payment._id).lean();
    const heldBooking = await Booking.findById(payment.booking).lean();
    expect(refund).toMatchObject({ status: 'requires_reconciliation', amountMinor: 5000 });
    expect(refund.providerIdempotencyKey).toBe(`refund:${refund._id}`);
    expect(reserved).toMatchObject({ reservedRefundMinor: 5000, refundedAmountMinor: 0 });
    expect(heldBooking.refundAllocatedMinor).toBe(5000);
    expect(await LedgerEntry.countDocuments({ type: 'refund', payment: payment._id })).toBe(0);

    await ageRecord(Refund, refund._id);
    const stats = await paymentService.reconcilePayments();
    expect(stats.refunds).toBe(1);

    const completed = await Refund.findById(refund._id).lean();
    const settledPayment = await Payment.findById(payment._id).lean();
    expect(completed).toMatchObject({
      status: 'succeeded',
      providerIdempotencyKey: refund.providerIdempotencyKey,
    });
    expect(completed.providerRefundId).toMatch(/^mock_re_/);
    expect(settledPayment).toMatchObject({
      status: 'partially_refunded',
      reservedRefundMinor: 0,
      refundedAmountMinor: 5000,
    });
    expect(calls).toBe(2);
  });

  test('external partial refunds are recorded by provider refund id and their own amounts', async () => {
    const { payment } = await createPaidBooking();
    const firstId = 're_external_partial_1';
    const secondId = 're_external_partial_2';

    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'charge.refund.updated',
      data: {
        object: {
          id: firstId,
          object: 'refund',
          payment_intent: payment.providerPaymentId,
          charge: payment.providerChargeId,
          amount: 3000,
          currency: 'usd',
          status: 'succeeded',
        },
      },
    }).expect(200);

    const chargeRefunded = {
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
            data: [
              { id: firstId, amount: 3000, currency: 'usd', status: 'succeeded' },
              { id: secondId, amount: 2000, currency: 'usd', status: 'succeeded' },
            ],
          },
        },
      },
    };
    await sendStripeEvent(chargeRefunded).expect(200);

    const duplicate = { ...chargeRefunded, id: nextEventId() };
    await sendStripeEvent(duplicate).expect(200);

    const refunds = await Refund.find({ payment: payment._id }).sort({ amountMinor: 1 }).lean();
    expect(refunds.map((refund) => ({ id: refund.providerRefundId, amount: refund.amountMinor }))).toEqual([
      { id: secondId, amount: 2000 },
      { id: firstId, amount: 3000 },
    ]);
    const savedPayment = await Payment.findById(payment._id).lean();
    expect(savedPayment).toMatchObject({ refundedAmountMinor: 5000, status: 'partially_refunded' });
    expect(await LedgerEntry.countDocuments({ type: 'refund', payment: payment._id })).toBe(2);
  });

  test('a late success after another payment settled creates one excess refund', async () => {
    const { bookingId } = await createBooking();
    const booking = await Booking.findById(bookingId);
    const makePayment = (status, amountMinor, suffix) =>
      Payment.create({
        reference: `PAY-FIN3-${suffix}`,
        booking: booking._id,
        user: booking.user,
        provider: 'stripe',
        currency: 'USD',
        method: 'card',
        amountMinor: 20000,
        receivedAmountMinor: amountMinor,
        capturedAmountMinor: amountMinor,
        status,
        active: false,
        paidAt: status === 'succeeded' ? new Date() : null,
        providerPaymentId: `pi_fin3_${suffix}`,
        providerChargeId: `ch_fin3_${suffix}`,
      });
    const failedPayment = await makePayment('failed', 0, 'late');
    const settledPayment = await makePayment('succeeded', 20000, 'settled');
    await Booking.updateOne(
      { _id: bookingId },
      {
        $set: {
          status: 'confirmed',
          paymentStatus: 'paid',
          paidAmountMinor: 20000,
          amountDueMinor: 20000,
          fullyPaidAt: new Date(),
          latestPayment: settledPayment._id,
        },
      }
    );

    await paymentService.markPaymentSucceeded(
      failedPayment,
      {
        amountMinor: 20000,
        amountReceivedMinor: 20000,
        currency: 'USD',
        providerStatus: 'succeeded',
        providerPaymentId: failedPayment.providerPaymentId,
        providerChargeId: failedPayment.providerChargeId,
      },
      owner,
      'fin3:late-success'
    );

    const refunds = await Refund.find({ payment: failedPayment._id }).lean();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amountMinor: 20000,
      trigger: 'late_payment',
      status: 'succeeded',
    });
    const latePayment = await Payment.findById(failedPayment._id).lean();
    expect(latePayment.status).toBe('refunded');
    const savedBooking = await Booking.findById(bookingId).lean();
    expect(savedBooking.paymentStatus).toBe('partially_refunded');

    await paymentService.markPaymentSucceeded(latePayment, {
      amountMinor: 20000,
      amountReceivedMinor: 20000,
      currency: 'USD',
      providerStatus: 'succeeded',
      providerPaymentId: latePayment.providerPaymentId,
      providerChargeId: latePayment.providerChargeId,
    });
    expect(await Refund.countDocuments({ payment: failedPayment._id })).toBe(1);
  });

  test('Stripe disputes hold booking payouts, debit the ledger, and reinstate winnings idempotently', async () => {
    const { bookingId, payment } = await createPaidBooking();
    const disputeId = 'dp_fin3_1';
    const baseDispute = {
      id: disputeId,
      object: 'dispute',
      amount: 5000,
      currency: 'usd',
      charge: payment.providerChargeId,
      payment_intent: payment.providerPaymentId,
      status: 'needs_response',
      reason: 'fraudulent',
    };

    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'charge.dispute.created',
      data: { object: baseDispute },
    }).expect(200);

    const dispute = await PaymentDispute.findOne({ providerDisputeId: disputeId }).lean();
    expect(dispute).toMatchObject({ status: 'open', amountMinor: 5000 });
    expect((await Booking.findById(bookingId).lean()).disputeHoldMinor).toBe(5000);
    await expect(
      payoutService.createPayout(
        adminActor,
        {
          recipient: userOne._id.toString(),
          amountMinor: 5000,
          currency: 'USD',
          provider: 'manual',
          booking: bookingId,
        },
        'fin3:dispute-payout'
      )
    ).rejects.toMatchObject({ errorCode: 'PAYOUT_BLOCKED_BY_DISPUTE' });

    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'charge.dispute.funds_withdrawn',
      data: { object: baseDispute },
    }).expect(200);
    expect(await ledgerService.getBalance('USD')).toBe(15000);

    const closed = {
      id: nextEventId(),
      object: 'event',
      type: 'charge.dispute.closed',
      data: { object: { ...baseDispute, status: 'won' } },
    };
    await sendStripeEvent(closed).expect(200);
    await sendStripeEvent(closed).expect(200);
    await sendStripeEvent({ ...closed, id: nextEventId() }).expect(200);

    const resolved = await PaymentDispute.findOne({ providerDisputeId: disputeId }).lean();
    expect(resolved.status).toBe('won');
    expect((await Booking.findById(bookingId).lean()).disputeHoldMinor).toBe(0);
    expect(await ledgerService.getBalance('USD')).toBe(20000);
    expect(await LedgerEntry.countDocuments({ type: 'adjustment', payment: payment._id })).toBe(2);
  });

  test('out-of-order dispute events still converge to a balanced ledger', async () => {
    const { bookingId, payment } = await createPaidBooking();
    const dispute = {
      id: 'dp_fin3_out_of_order',
      object: 'dispute',
      amount: 2000,
      currency: 'usd',
      charge: payment.providerChargeId,
      payment_intent: payment.providerPaymentId,
      status: 'won',
      reason: 'fraudulent',
    };

    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'charge.dispute.closed',
      data: { object: dispute },
    }).expect(200);
    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'charge.dispute.funds_withdrawn',
      data: { object: { ...dispute, status: 'needs_response' } },
    }).expect(200);

    const savedDispute = await PaymentDispute.findOne({ providerDisputeId: dispute.id }).lean();
    expect(savedDispute).toMatchObject({ status: 'won', amountMinor: 2000 });
    expect(savedDispute.fundsWithdrawnAt).toBeTruthy();
    expect((await Booking.findById(bookingId).lean()).disputeHoldMinor).toBe(0);
    expect(await ledgerService.getBalance('USD')).toBe(20000);
  });

  test('partial transfer reversals restore only the actual reversed amount and are idempotent', async () => {
    await createPaidBooking();
    await PayoutAccount.create({
      user: userOne._id,
      provider: 'stripe_connect',
      providerAccountId: 'acct_fin3_partial',
      status: 'active',
      onboardingComplete: true,
      payoutsEnabled: true,
      chargesEnabled: true,
      detailsSubmitted: true,
    });
    const payout = await payoutService.createPayout(
      adminActor,
      {
        recipient: userOne._id.toString(),
        amountMinor: 5000,
        currency: 'USD',
        provider: 'stripe_connect',
        providerAccountId: 'acct_fin3_partial',
      },
      'fin3:payout'
    );
    expect(payout.status).toBe('paid');
    expect(await ledgerService.getBalance('USD')).toBe(15000);

    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'transfer.reversed',
      data: { object: { id: payout.providerTransferId, object: 'transfer', amount_reversed: 2000 } },
    }).expect(200);
    let savedPayout = await Payout.findById(payout._id).lean();
    expect(savedPayout).toMatchObject({ status: 'partially_reversed', reversedAmountMinor: 2000 });
    expect(await ledgerService.getBalance('USD')).toBe(17000);

    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'transfer.reversed',
      data: { object: { id: payout.providerTransferId, object: 'transfer', amount_reversed: 5000 } },
    }).expect(200);
    savedPayout = await Payout.findById(payout._id).lean();
    expect(savedPayout).toMatchObject({ status: 'failed', reversedAmountMinor: 5000 });
    expect(await ledgerService.getBalance('USD')).toBe(20000);

    await sendStripeEvent({
      id: nextEventId(),
      object: 'event',
      type: 'transfer.reversed',
      data: { object: { id: payout.providerTransferId, object: 'transfer', amount_reversed: 1000 } },
    }).expect(200);
    savedPayout = await Payout.findById(payout._id).lean();
    expect(savedPayout).toMatchObject({ status: 'failed', reversedAmountMinor: 5000 });
    expect(await ledgerService.getBalance('USD')).toBe(20000);
    expect(await LedgerEntry.countDocuments({ type: 'adjustment', payout: payout._id })).toBe(2);
  });
});
