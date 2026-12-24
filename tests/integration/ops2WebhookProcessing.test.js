const request = require('supertest');
const httpStatus = require('http-status');
const stripe = require('stripe');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { WebhookEvent } = require('../../src/models');
const { webhookService } = require('../../src/services');

setupTestDB();

const rawBody = JSON.stringify({
  id: 'evt_ops2_processing',
  object: 'event',
  type: 'payment_intent.succeeded',
  data: { object: {} },
});

describe('OPS-2 webhook processing lease', () => {
  test('does not acknowledge a duplicate while an outcome is still processing', async () => {
    const first = await webhookService._internal.beginEvent({
      provider: 'stripe',
      eventId: 'evt_ops2_processing',
      type: 'payment_intent.succeeded',
      rawBody,
    });
    expect(first.replay).toBe(false);
    await expect(
      webhookService._internal.beginEvent({
        provider: 'stripe',
        eventId: 'evt_ops2_processing',
        type: 'payment_intent.succeeded',
        rawBody,
      })
    ).rejects.toMatchObject({ statusCode: httpStatus.CONFLICT, errorCode: 'PAYMENT_WEBHOOK_IN_PROGRESS' });

    const storedDuringProcessing = await WebhookEvent.findById(first.event._id).select('+payload');
    expect(storedDuringProcessing).toMatchObject({ status: 'processing', attempts: 1 });
    expect(storedDuringProcessing.processingOwner).toBe(first.event.processingOwner);

    await webhookService._internal.finishEvent(first.event, 'ignored');
    const duplicate = await webhookService._internal.beginEvent({
      provider: 'stripe',
      eventId: 'evt_ops2_processing',
      type: 'payment_intent.succeeded',
      rawBody,
    });
    expect(duplicate.replay).toBe(true);
    expect(duplicate.event.status).toBe('ignored');
  });

  test('the HTTP endpoint returns non-2xx to a duplicate during active processing', async () => {
    const event = JSON.parse(rawBody);
    const hash = webhookService._internal.payloadHash(rawBody);
    await WebhookEvent.create({
      provider: 'stripe',
      eventId: event.id,
      type: event.type,
      status: 'processing',
      attempts: 1,
      payloadHash: hash,
      payload: rawBody,
      processingOwner: 'other-live-worker',
      processingExpiresAt: new Date(Date.now() + 60 * 1000),
    });
    const signature = stripe.webhooks.generateTestHeaderString({
      payload: rawBody,
      secret: config.payments.stripe.webhookSecret,
    });
    const response = await request(app)
      .post('/v1/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', signature)
      .send(rawBody);
    expect(response.status).toBe(httpStatus.CONFLICT);
    expect(response.body.errorCode).toBe('PAYMENT_WEBHOOK_IN_PROGRESS');
  });

  test('reclaims only expired processing leases and lets the provider retry', async () => {
    const stale = await WebhookEvent.create({
      provider: 'stripe',
      eventId: 'evt_ops2_stale',
      type: 'payment_intent.succeeded',
      status: 'processing',
      attempts: 1,
      payloadHash: webhookService._internal.payloadHash('stale-body'),
      payload: 'stale-body',
      processingOwner: 'dead-worker',
      processingExpiresAt: new Date(Date.now() - 1000),
    });
    const active = await WebhookEvent.create({
      provider: 'stripe',
      eventId: 'evt_ops2_active',
      type: 'payment_intent.succeeded',
      status: 'processing',
      attempts: 1,
      payloadHash: webhookService._internal.payloadHash('active-body'),
      payload: 'active-body',
      processingOwner: 'live-worker',
      processingExpiresAt: new Date(Date.now() + 60 * 1000),
    });

    expect(await webhookService.reclaimStaleWebhookEvents()).toEqual({ reclaimed: 1 });
    expect(await WebhookEvent.findById(stale._id)).toMatchObject({
      status: 'failed',
      processingOwner: null,
      processingExpiresAt: null,
    });
    expect(await WebhookEvent.findById(active._id)).toMatchObject({
      status: 'processing',
      processingOwner: 'live-worker',
    });

    const retried = await webhookService._internal.beginEvent({
      provider: 'stripe',
      eventId: 'evt_ops2_stale',
      type: 'payment_intent.succeeded',
      rawBody: 'stale-body',
    });
    expect(retried.replay).toBe(false);
    expect(retried.event._id.equals(stale._id)).toBe(true);
    expect(retried.event.attempts).toBe(2);
    await webhookService._internal.finishEvent(retried.event, 'ignored');
    const stored = await WebhookEvent.findById(stale._id);
    expect(stored).toMatchObject({ status: 'ignored', processingOwner: null });
  });
});
