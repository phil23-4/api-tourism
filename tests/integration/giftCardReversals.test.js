const request = require('supertest');
const httpStatus = require('http-status');
const Stripe = require('stripe');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const {
  AuditEvent,
  GiftCard,
  GiftCardOrder,
  GiftCardOrderException,
  GiftCardOrderReversal,
  LedgerEntry,
} = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');
const { paynowProvider, mockProvider } = require('../../src/services/payments');
const giftCardPurchaseService = require('../../src/services/giftCardPurchase.service');

setupTestDB();

let eventSequence = 0;
const nextEventId = () => {
  eventSequence += 1;
  return `evt_gift_reversal_${Date.now()}_${eventSequence}`;
};

const createOrder = (overrides = {}) =>
  request(app)
    .post('/v1/gift-cards/orders')
    .send({
      productId: 'usd-25',
      provider: 'stripe',
      purchaserName: 'Gift Buyer',
      purchaserEmail: 'buyer@example.com',
      recipientEmail: 'recipient@example.com',
      ...overrides,
    })
    .expect(httpStatus.CREATED);

const sendStripeEvent = (event) => {
  const payload = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: config.payments.stripe.webhookSecret,
  });
  return request(app)
    .post('/v1/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', signature)
    .send(payload);
};

const sendPaynow = (order, status = 'Paid') => {
  const fields = {
    status,
    reference: order.reference,
    paynowreference: order.providerPaymentId,
    amount: (order.amountMinor / 100).toFixed(2),
    pollurl: order.checkoutPollUrl || 'https://mock.paynow.local/poll',
  };
  const values = [fields.status, fields.reference, fields.paynowreference, fields.amount, fields.pollurl];
  const hash = paynowProvider.signValues(values);
  return request(app)
    .post('/v1/webhooks/paynow')
    .set('Content-Type', 'application/x-www-form-urlencoded')
    .send(new URLSearchParams({ ...fields, hash }).toString());
};

const fulfilStripeOrder = async () => {
  const created = await createOrder();
  const order = await GiftCardOrder.findById(created.body.order.id);
  await sendStripeEvent({
    id: nextEventId(),
    object: 'event',
    type: 'payment_intent.succeeded',
    data: {
      object: {
        id: order.providerPaymentId,
        object: 'payment_intent',
        amount: order.amountMinor,
        amount_received: order.amountMinor,
        currency: 'usd',
        status: 'succeeded',
        latest_charge: order.providerChargeId,
        metadata: { giftCardOrderId: order._id.toString() },
      },
    },
  }).expect(httpStatus.OK);
  return {
    order: await GiftCardOrder.findById(order._id),
    giftCard: await GiftCard.findOne({ sourceOrder: order._id }),
  };
};

const chargeRefundEvent = (order, amountMinor, refundId = 're_gift_partial') => ({
  id: nextEventId(),
  object: 'event',
  type: 'charge.refunded',
  data: {
    object: {
      id: order.providerChargeId,
      object: 'charge',
      payment_intent: order.providerPaymentId,
      amount_refunded: amountMinor,
      currency: 'usd',
      refunds: {
        data: [{ id: refundId, object: 'refund', amount: amountMinor, currency: 'usd', status: 'succeeded' }],
      },
    },
  },
});

describe('Gift-card reversal and chargeback handling', () => {
  beforeEach(() => {
    mockProvider.reset();
  });

  test('reduces only unspent value on a partial refund and stays idempotent across refund events', async () => {
    const { order, giftCard } = await fulfilStripeOrder();
    await GiftCard.updateOne({ _id: giftCard._id }, { $set: { balanceMinor: 1500 } });

    const event = chargeRefundEvent(order, 500);
    await sendStripeEvent(event).expect(httpStatus.OK);
    const reversal = await GiftCardOrderReversal.findOne({ providerReversalId: 're_gift_partial' });
    expect(reversal).toMatchObject({
      order: order._id,
      giftCard: giftCard._id,
      kind: 'refund',
      amountMinor: 500,
      appliedMinor: 500,
      shortfallMinor: 0,
      status: 'completed',
    });
    const afterRefund = await GiftCardOrder.findById(order._id);
    expect(afterRefund).toMatchObject({ status: 'fulfilled', reversedMinor: 500, shortfallMinor: 0 });
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(1000);
    expect(await GiftCardOrderException.countDocuments()).toBe(0);

    const cash = await LedgerEntry.find({ type: 'gift_card_reversal', account: 'platform_cash' });
    const liability = await LedgerEntry.find({ type: 'gift_card_reversal', account: 'gift_card_liability' });
    expect(cash).toHaveLength(1);
    expect(cash[0]).toMatchObject({ amountMinor: 500, direction: 'out' });
    expect(liability).toHaveLength(1);
    expect(liability[0]).toMatchObject({ amountMinor: 500, direction: 'out' });

    await sendStripeEvent({ ...event, id: nextEventId() }).expect(httpStatus.OK);
    expect(await GiftCardOrderReversal.countDocuments()).toBe(1);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_reversal' })).toBe(2);
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(1000);
  });

  test('reverses unspent liability and records an open exception for already-spent value', async () => {
    const { order, giftCard } = await fulfilStripeOrder();
    await GiftCard.updateOne({ _id: giftCard._id }, { $set: { balanceMinor: 1000 } });

    await sendStripeEvent(chargeRefundEvent(order, order.amountMinor, 're_gift_full')).expect(httpStatus.OK);
    const reversal = await GiftCardOrderReversal.findOne({ providerReversalId: 're_gift_full' });
    expect(reversal).toMatchObject({ amountMinor: 2500, appliedMinor: 1000, shortfallMinor: 1500 });
    expect(await GiftCardOrderException.countDocuments({ status: 'open' })).toBe(1);
    const exception = await GiftCardOrderException.findOne({ reversal: reversal._id });
    expect(exception).toMatchObject({
      order: order._id,
      giftCard: giftCard._id,
      provider: 'stripe',
      kind: 'refund',
      shortfallMinor: 1500,
      currency: 'USD',
      status: 'open',
    });

    const finalOrder = await GiftCardOrder.findById(order._id);
    expect(finalOrder).toMatchObject({ status: 'reversed', reversedMinor: 2500, shortfallMinor: 1500 });
    const finalCard = await GiftCard.findById(giftCard._id);
    expect(finalCard).toMatchObject({ balanceMinor: 0, status: 'void' });
    expect(finalCard.voidReason).toContain('refund');

    const cash = await LedgerEntry.findOne({ type: 'gift_card_reversal', account: 'platform_cash' });
    const liability = await LedgerEntry.findOne({ type: 'gift_card_reversal', account: 'gift_card_liability' });
    expect(cash.amountMinor).toBe(2500);
    expect(liability.amountMinor).toBe(1000);

    const balance = await request(app)
      .post('/v1/gift-cards/balance')
      .send({ code: finalCard.code, email: 'recipient@example.com' })
      .expect(httpStatus.OK);
    expect(balance.body.giftCard).toMatchObject({ status: 'void', balanceMinor: 0 });

    await insertUsers([admin, userOne]);
    await request(app)
      .get('/v1/admin/gift-card-orders/exceptions')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    const listed = await request(app)
      .get('/v1/admin/gift-card-orders/exceptions')
      .query({ status: 'open' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(listed.body.exceptions.totalResults).toBe(1);
    expect(listed.body.exceptions.results[0]).toMatchObject({ shortfallMinor: 1500, status: 'open' });

    const resolved = await request(app)
      .post(`/v1/admin/gift-card-orders/exceptions/${exception._id}/resolve`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ resolution: 'Recorded as a finance receivable' })
      .expect(httpStatus.OK);
    expect(resolved.body.exception).toMatchObject({
      status: 'resolved',
      resolution: 'Recorded as a finance receivable',
    });
    expect(resolved.body.exception.resolvedBy.toString()).toBe(admin._id.toHexString());
    expect(await AuditEvent.countDocuments({ action: 'gift_card.reversal_recorded' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'gift_card.exception_recorded' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'gift_card.exception_resolved' })).toBe(1);
  });

  test('maps a Stripe dispute debit to a chargeback reversal', async () => {
    const { order, giftCard } = await fulfilStripeOrder();
    const event = {
      id: nextEventId(),
      object: 'event',
      type: 'charge.dispute.created',
      data: {
        object: {
          id: 'dp_gift_1',
          object: 'dispute',
          amount: 2500,
          currency: 'usd',
          charge: order.providerChargeId,
          payment_intent: order.providerPaymentId,
          status: 'needs_response',
        },
      },
    };
    await sendStripeEvent(event).expect(httpStatus.OK);

    const reversal = await GiftCardOrderReversal.findOne({ providerReversalId: 'dp_gift_1' });
    expect(reversal).toMatchObject({ kind: 'chargeback', amountMinor: 2500, appliedMinor: 2500 });
    expect((await GiftCardOrder.findById(order._id)).status).toBe('reversed');
    expect((await GiftCard.findById(giftCard._id)).status).toBe('void');
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_reversal' })).toBe(2);

    await sendStripeEvent({ ...event, id: nextEventId() }).expect(httpStatus.OK);
    expect(await GiftCardOrderReversal.countDocuments({ providerReversalId: 'dp_gift_1' })).toBe(1);
  });

  test('maps a Paynow refunded webhook to the same liability reversal path', async () => {
    const created = await createOrder({ provider: 'paynow', method: 'paynow' });
    const order = await GiftCardOrder.findById(created.body.order.id);
    await sendPaynow(order, 'Paid').expect(httpStatus.OK);
    expect((await GiftCardOrder.findById(order._id)).status).toBe('fulfilled');
    const giftCard = await GiftCard.findOne({ sourceOrder: order._id });

    await sendPaynow(order, 'Refunded').expect(httpStatus.OK);
    const reversal = await GiftCardOrderReversal.findOne({ provider: 'paynow' });
    expect(reversal).toMatchObject({
      order: order._id,
      kind: 'refund',
      amountMinor: 2500,
      appliedMinor: 2500,
      shortfallMinor: 0,
    });
    expect((await GiftCard.findById(giftCard._id)).status).toBe('void');
    expect((await GiftCardOrder.findById(order._id)).status).toBe('reversed');
  });

  test('rejects reversals beyond the paid order amount before mutating the gift card', async () => {
    const { order, giftCard } = await fulfilStripeOrder();
    await sendStripeEvent(chargeRefundEvent(order, 2500, 're_gift_full')).expect(httpStatus.OK);
    const before = await GiftCard.findById(giftCard._id);

    await expect(
      giftCardPurchaseService.recordProviderReversal({
        order: await GiftCardOrder.findById(order._id),
        kind: 'refund',
        providerReversalId: 're_gift_too_much',
        amountMinor: 1,
        currency: 'USD',
      })
    ).rejects.toMatchObject({ errorCode: 'GIFT_CARD_REVERSAL_EXCEEDS_ORDER' });
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(before.balanceMinor);
  });
});
