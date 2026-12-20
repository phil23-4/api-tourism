const request = require('supertest');
const httpStatus = require('http-status');
const Stripe = require('stripe');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { GiftCard, GiftCardOrder, LedgerEntry, Notification, Payment, WebhookEvent } = require('../../src/models');
const { paynowProvider, mockProvider } = require('../../src/services/payments');
const giftCardPurchaseService = require('../../src/services/giftCardPurchase.service');

setupTestDB();

let eventSequence = 0;
const nextEventId = () => {
  eventSequence += 1;
  return `evt_gift_card_${Date.now()}_${eventSequence}`;
};

const orderPayload = (overrides = {}) => ({
  productId: 'usd-25',
  provider: 'stripe',
  purchaserName: 'Gift Buyer',
  purchaserEmail: 'buyer@example.com',
  recipientName: 'Gift Recipient',
  recipientEmail: 'recipient@example.com',
  ...overrides,
});

const createOrder = (payload = orderPayload(), idempotencyKey = null) => {
  const req = request(app).post('/v1/gift-cards/orders').send(payload);
  if (idempotencyKey) req.set('Idempotency-Key', idempotencyKey);
  return req;
};

const stripeGiftEvent = (order, overrides = {}) => ({
  id: nextEventId(),
  object: 'event',
  type: 'payment_intent.succeeded',
  data: {
    object: {
      id: order.providerPaymentId,
      object: 'payment_intent',
      amount: order.amountMinor,
      amount_received: order.amountMinor,
      currency: order.currency.toLowerCase(),
      status: 'succeeded',
      latest_charge: 'ch_test_gift_card',
      metadata: { giftCardOrderId: order._id.toString() },
      ...overrides,
    },
  },
});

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

const sendPaynowWebhook = (order) => {
  const fields = {
    status: 'Paid',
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

describe('Public gift-card purchase and balance', () => {
  beforeEach(async () => {
    mockProvider.reset();
  });

  test('lists server-authoritative products without requiring authentication', async () => {
    const res = await request(app).get('/v1/gift-cards/products').expect(httpStatus.OK);
    expect(res.body.products).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'usd-25', amountMinor: 2500, currency: 'USD' })])
    );
    expect(res.body.products.find((product) => product.id === 'usd-25').providers).toEqual(
      expect.arrayContaining(['stripe', 'paynow'])
    );
  });

  test('starts an order, fulfils it from a verified Stripe webhook, and exposes scoped status', async () => {
    const created = await createOrder(orderPayload({ amountMinor: 1, currency: 'ZiG' })).expect(httpStatus.CREATED);
    const { order, receiptToken, checkout } = created.body;
    expect(order).toMatchObject({
      status: 'pending_payment',
      amountMinor: 2500,
      currency: 'USD',
      provider: 'stripe',
      method: 'card',
    });
    expect(order).not.toHaveProperty('giftCard');
    expect(checkout.clientSecret).toBeTruthy();
    expect(receiptToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);

    const stored = await GiftCardOrder.findById(order.id);
    expect(stored.receiptTokenHash).not.toBe(receiptToken);
    expect(await GiftCard.countDocuments()).toBe(0);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_purchase' })).toBe(0);
    expect(await Payment.countDocuments()).toBe(0);

    await request(app).get(`/v1/gift-cards/orders/${order.id}`).expect(httpStatus.NOT_FOUND);
    await request(app)
      .get(`/v1/gift-cards/orders/${order.id}`)
      .set('X-Gift-Card-Receipt-Token', 'wrong-token')
      .expect(httpStatus.NOT_FOUND);
    const pending = await request(app)
      .get(`/v1/gift-cards/orders/${order.id}`)
      .set('X-Gift-Card-Receipt-Token', receiptToken)
      .expect(httpStatus.OK);
    expect(pending.body.order.status).toBe('pending_payment');
    expect(pending.body).not.toHaveProperty('giftCard');

    const webhookEvent = stripeGiftEvent(stored);
    await sendStripeEvent(webhookEvent).expect(httpStatus.OK);

    const fulfilledOrder = await GiftCardOrder.findById(order.id);
    expect(fulfilledOrder).toMatchObject({ status: 'fulfilled', providerPaymentId: stored.providerPaymentId });
    expect(fulfilledOrder.paidAt).toBeTruthy();
    expect(fulfilledOrder.fulfilledAt).toBeTruthy();
    const giftCard = await GiftCard.findOne({ sourceOrder: fulfilledOrder._id });
    expect(giftCard).toMatchObject({
      initialAmountMinor: 2500,
      balanceMinor: 2500,
      currency: 'USD',
      status: 'active',
      recipientEmail: 'recipient@example.com',
      purchaserEmail: 'buyer@example.com',
    });
    // eslint-disable-next-line security/detect-unsafe-regex
    expect(giftCard.code).toMatch(/^GIFT-(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/);
    expect(fulfilledOrder.giftCard.toString()).toBe(giftCard._id.toString());

    const purchases = await LedgerEntry.find({ type: 'gift_card_purchase' });
    const issues = await LedgerEntry.find({ type: 'gift_card_issue' });
    expect(purchases).toHaveLength(1);
    expect(purchases[0]).toMatchObject({
      amountMinor: 2500,
      currency: 'USD',
      direction: 'in',
      account: 'platform_cash',
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ amountMinor: 2500, direction: 'in', account: 'gift_card_liability' });
    expect(await Payment.countDocuments()).toBe(0);

    const notification = await Notification.findOne({ type: 'gift_card.purchased' });
    expect(notification).toMatchObject({
      recipient: 'recipient@example.com',
      status: 'pending',
      payload: { giftCardCode: giftCard.code, amountMinor: 2500, currency: 'USD' },
    });

    const status = await request(app)
      .get(`/v1/gift-cards/orders/${order.id}`)
      .set('X-Gift-Card-Receipt-Token', receiptToken)
      .expect(httpStatus.OK);
    expect(status.body.giftCard).toMatchObject({
      code: giftCard.code,
      status: 'active',
      balanceMinor: 2500,
      currency: 'USD',
    });

    await sendStripeEvent(webhookEvent).expect(httpStatus.OK);
    await sendStripeEvent(stripeGiftEvent(stored)).expect(httpStatus.OK);
    expect(await GiftCard.countDocuments({ sourceOrder: fulfilledOrder._id })).toBe(1);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_purchase' })).toBe(1);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_issue' })).toBe(1);
    expect(await Notification.countDocuments({ type: 'gift_card.purchased' })).toBe(1);
  });

  test('recovers a missed webhook through the provider reconciliation path', async () => {
    const created = await createOrder().expect(httpStatus.CREATED);
    const order = await GiftCardOrder.findById(created.body.order.id);
    mockProvider.setPaymentStatus(order, 'succeeded', {
      amountReceivedMinor: order.amountMinor,
      providerChargeId: 'mock_ch_recovered',
      providerStatus: 'succeeded',
    });

    const stats = await giftCardPurchaseService.reconcilePendingOrders({ olderThanMinutes: 0 });
    expect(stats).toMatchObject({ orders: 1, fulfilled: 1, errors: 0 });
    expect((await GiftCardOrder.findById(order._id)).status).toBe('fulfilled');
    expect(await GiftCard.countDocuments({ sourceOrder: order._id })).toBe(1);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_purchase' })).toBe(1);
  });

  test('fulfils a Paynow order from its hash-verified webhook and checks balance by code plus email', async () => {
    const created = await createOrder(orderPayload({ provider: 'paynow', method: 'paynow', recipientEmail: '' })).expect(
      httpStatus.CREATED
    );
    expect(created.body.checkout.redirectUrl).toContain('mock.paynow.local');
    const stored = await GiftCardOrder.findById(created.body.order.id);

    await sendPaynowWebhook(stored).expect(httpStatus.OK);
    const fulfilled = await GiftCardOrder.findById(created.body.order.id);
    expect(fulfilled.status).toBe('fulfilled');
    const giftCard = await GiftCard.findOne({ sourceOrder: fulfilled._id });
    expect(giftCard.recipientEmail).toBe('buyer@example.com');
    expect(giftCard.purchaserEmail).toBe('buyer@example.com');

    const byRecipient = await request(app)
      .post('/v1/gift-cards/balance')
      .send({ code: giftCard.code, email: 'buyer@example.com' })
      .expect(httpStatus.OK);
    expect(byRecipient.body.giftCard).toMatchObject({ status: 'active', balanceMinor: 2500, currency: 'USD' });
    expect(byRecipient.body.giftCard).not.toHaveProperty('code');

    const wrongEmail = await request(app)
      .post('/v1/gift-cards/balance')
      .send({ code: giftCard.code, email: 'someone@example.com' })
      .expect(httpStatus.NOT_FOUND);
    expect(wrongEmail.body.errorCode).toBe('GIFT_CARD_NOT_FOUND');
    const wrongCode = await request(app)
      .post('/v1/gift-cards/balance')
      .send({ code: 'GIFT-0000-0000-0000-0000-0000-0000-0000-0000', email: 'buyer@example.com' })
      .expect(httpStatus.NOT_FOUND);
    expect(wrongCode.body.errorCode).toBe('GIFT_CARD_NOT_FOUND');

    await GiftCard.updateOne({ _id: giftCard._id }, { $set: { expiresAt: new Date(0) } });
    const expired = await request(app)
      .post('/v1/gift-cards/balance')
      .send({ code: giftCard.code, email: 'buyer@example.com' })
      .expect(httpStatus.OK);
    expect(expired.body.giftCard).toMatchObject({ status: 'expired', balanceMinor: 0 });
  });

  test('replays an idempotent order request and rejects a reused key with different details', async () => {
    const first = await createOrder(orderPayload(), 'gift-order-key-1').expect(httpStatus.CREATED);
    const second = await createOrder(orderPayload(), 'gift-order-key-1').expect(httpStatus.OK);
    expect(second.body.replayed).toBe(true);
    expect(second.body.order.id).toBe(first.body.order.id);
    expect(second.body.order.status).toBe('pending_payment');
    expect(second.body.checkout.clientSecret).toBeTruthy();
    expect(second.body.receiptToken).not.toBe(first.body.receiptToken);
    expect(await GiftCardOrder.countDocuments()).toBe(1);

    const conflict = await createOrder(orderPayload({ purchaserName: 'Someone Else' }), 'gift-order-key-1').expect(
      httpStatus.CONFLICT
    );
    expect(conflict.body.errorCode).toBe('GIFT_CARD_ORDER_IDEMPOTENCY_CONFLICT');

    const badKey = await request(app)
      .post('/v1/gift-cards/orders')
      .set('Idempotency-Key', 'short')
      .send(orderPayload())
      .expect(httpStatus.BAD_REQUEST);
    expect(badKey.body.errorCode).toBe('IDEMPOTENCY_KEY_INVALID');
  });

  test('rejects a mismatched provider amount without issuing a card', async () => {
    const created = await createOrder().expect(httpStatus.CREATED);
    const order = await GiftCardOrder.findById(created.body.order.id);
    const event = stripeGiftEvent(order, { amount: 9999, amount_received: 9999 });
    await sendStripeEvent(event).expect(httpStatus.CONFLICT);

    expect((await GiftCardOrder.findById(order._id)).status).toBe('pending_payment');
    expect((await GiftCardOrder.findById(order._id)).giftCard).toBeNull();
    expect(await GiftCard.countDocuments()).toBe(0);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_purchase' })).toBe(0);
    expect(await WebhookEvent.countDocuments({ status: 'failed' })).toBe(1);
  });

  test('allows a later successful provider event after a failed payment attempt', async () => {
    const created = await createOrder().expect(httpStatus.CREATED);
    const order = await GiftCardOrder.findById(created.body.order.id);
    const failedEvent = {
      ...stripeGiftEvent(order, {
        status: 'requires_payment_method',
        last_payment_error: { code: 'card_declined', message: 'Declined' },
      }),
      type: 'payment_intent.payment_failed',
      id: nextEventId(),
    };
    await sendStripeEvent(failedEvent).expect(httpStatus.OK);
    expect((await GiftCardOrder.findById(order._id)).status).toBe('failed');

    await sendStripeEvent(stripeGiftEvent(order)).expect(httpStatus.OK);
    expect((await GiftCardOrder.findById(order._id)).status).toBe('fulfilled');
    expect(await GiftCard.countDocuments({ sourceOrder: order._id })).toBe(1);
  });
});
