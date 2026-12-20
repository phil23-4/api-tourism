const request = require('supertest');
const httpStatus = require('http-status');
const crypto = require('crypto');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, WebhookEvent } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Webhook event inspection', () => {
  let failed;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    [failed] = await WebhookEvent.create([
      {
        provider: 'stripe',
        eventId: 'evt_failed_1',
        type: 'payment_intent.payment_failed',
        status: 'failed',
        attempts: 2,
        error: 'Provider amount mismatch',
        payloadHash: 'a'.repeat(64),
      },
      {
        provider: 'paynow',
        eventId: 'pn_processed_1',
        type: 'paynow.result',
        status: 'processed',
        attempts: 1,
        payloadHash: 'b'.repeat(64),
        processedAt: new Date(),
      },
    ]);
  });

  test('lists events with provider/status filters and a status summary', async () => {
    const all = await request(app)
      .get('/v1/admin/webhooks')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(all.body.webhookEvents.totalResults).toBe(2);
    expect(all.body.webhookEvents.summary).toEqual({ failed: 1, processed: 1 });

    const filtered = await request(app)
      .get('/v1/admin/webhooks')
      .query({ provider: 'stripe', status: 'failed' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(filtered.body.webhookEvents.totalResults).toBe(1);
    expect(filtered.body.webhookEvents.results[0]).toMatchObject({
      eventId: 'evt_failed_1',
      status: 'failed',
      attempts: 2,
      error: 'Provider amount mismatch',
    });
    expect(filtered.body.webhookEvents.summary).toEqual({ failed: 1 });
  });

  test('returns event detail and hides inaccessible records', async () => {
    const detail = await request(app)
      .get(`/v1/admin/webhooks/${failed._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(detail.body.webhookEvent).toMatchObject({
      id: failed._id.toHexString(),
      provider: 'stripe',
      type: 'payment_intent.payment_failed',
    });

    await request(app)
      .get('/v1/admin/webhooks')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    const missing = await request(app)
      .get('/v1/admin/webhooks/507f1f77bcf86cd799439011')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('WEBHOOK_EVENT_NOT_FOUND');
  });

  test('retains raw payloads and replays a failed event without provider re-verification', async () => {
    const payload = 'status=Paid&reference=MISSING-REF&amount=10.00&hash=replayhash';
    const event = await WebhookEvent.create({
      provider: 'paynow',
      eventId: 'replayhash',
      type: 'paynow.paid',
      status: 'failed',
      attempts: 1,
      payload,
      payloadHash: crypto.createHash('sha256').update(payload).digest('hex'),
      error: 'Original failure',
      expireAt: new Date(Date.now() + 60 * 60 * 1000),
    });

    const detail = await request(app)
      .get(`/v1/admin/webhooks/${event._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(detail.body.webhookEvent.payload).toBe(payload);

    const replay = await request(app)
      .post(`/v1/admin/webhooks/${event._id}/replay`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Provider outage resolved' })
      .expect(httpStatus.ACCEPTED);
    expect(replay.body.webhookEvent).toMatchObject({
      status: 'ignored',
      attempts: 2,
      replayCount: 1,
      error: null,
    });
    expect(replay.body.webhookEvent.lastReplayedAt).toBeTruthy();
    expect(await AuditEvent.countDocuments({ action: 'webhook.replayed' })).toBe(1);

    const notReplayable = await request(app)
      .post(`/v1/admin/webhooks/${event._id}/replay`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({})
      .expect(httpStatus.CONFLICT);
    expect(notReplayable.body.errorCode).toBe('WEBHOOK_EVENT_NOT_REPLAYABLE');
  });

  test('rejects replay for legacy events without retained payloads and requires permission', async () => {
    const legacy = await WebhookEvent.create({
      provider: 'stripe',
      eventId: 'evt_legacy_failed',
      status: 'failed',
      payloadHash: 'c'.repeat(64),
    });
    const noPayload = await request(app)
      .post(`/v1/admin/webhooks/${legacy._id}/replay`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({})
      .expect(httpStatus.CONFLICT);
    expect(noPayload.body.errorCode).toBe('WEBHOOK_PAYLOAD_UNAVAILABLE');

    await request(app)
      .post(`/v1/admin/webhooks/${failed._id}/replay`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({})
      .expect(httpStatus.FORBIDDEN);
  });
});
