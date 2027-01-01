const http = require('http');
const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { OutboundWebhook, OutboundWebhookDelivery, AuditEvent } = require('../../src/models');
const outboundWebhookService = require('../../src/services/outboundWebhook.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const adminAuth = { Authorization: `Bearer ${adminAccessToken}` };

describe('Outbound webhooks', () => {
  let server;
  let baseUrl;
  let mode;
  let received;

  beforeAll(async () => {
    received = [];
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        received.push({ headers: req.headers, body, url: req.url });
        res.statusCode = mode === 'fail' ? 500 : 204;
        res.end();
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    mode = 'ok';
    received = [];
  });

  const createEndpoint = (overrides = {}) =>
    request(app)
      .post('/v1/admin/outbound-webhooks')
      .set(adminAuth)
      .send({
        name: 'Partner Events',
        url: `${baseUrl}/hook`,
        events: ['booking.created', 'payment.succeeded', 'guide.verified'],
        ...overrides,
      });

  test('validates permission, URL, events, and returns the signing secret once', async () => {
    await insertUsers([admin, userOne]);

    const forbidden = await request(app)
      .post('/v1/admin/outbound-webhooks')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ name: 'No', url: `${baseUrl}/hook`, events: ['booking.created'] })
      .expect(httpStatus.FORBIDDEN);
    expect(forbidden.status).toBe(403);

    const badUrl = await createEndpoint({ url: 'ftp://example.com/hook' }).expect(httpStatus.BAD_REQUEST);
    expect(badUrl.body.errorCode).toBe('VALIDATION_ERROR');
    const badEvents = await createEndpoint({ events: ['not.an.event'] }).expect(httpStatus.BAD_REQUEST);
    expect(badEvents.body.errorCode).toBe('VALIDATION_ERROR');

    const created = await createEndpoint().expect(httpStatus.CREATED);
    expect(created.body.secret).toMatch(/^whsec_/);
    expect(created.body.webhook).toMatchObject({
      name: 'Partner Events',
      url: `${baseUrl}/hook`,
      events: ['booking.created', 'payment.succeeded', 'guide.verified'],
      active: true,
    });
    const webhookId = created.body.webhook.id;
    expect(created.body.webhook).not.toHaveProperty('secretCiphertext');

    const stored = await OutboundWebhook.findById(webhookId).lean();
    expect(stored.secretCiphertext).toBeDefined();
    expect(JSON.stringify(created.body.webhook)).not.toContain(stored.secretCiphertext);

    const list = await request(app).get('/v1/admin/outbound-webhooks').set(adminAuth).expect(httpStatus.OK);
    expect(list.body.webhooks.totalResults).toBe(1);

    const updated = await request(app)
      .patch(`/v1/admin/outbound-webhooks/${webhookId}`)
      .set(adminAuth)
      .send({ name: 'Partner Events v2' })
      .expect(httpStatus.OK);
    expect(updated.body.webhook.name).toBe('Partner Events v2');

    const rotated = await request(app)
      .post(`/v1/admin/outbound-webhooks/${webhookId}/rotate-secret`)
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(rotated.body.secret).not.toBe(created.body.secret);
    expect(rotated.body.secret).toMatch(/^whsec_/);

    const events = await AuditEvent.find({ resourceType: 'outbound_webhook' }).lean();
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['outbound_webhook.created', 'outbound_webhook.updated', 'outbound_webhook.secret_rotated'])
    );
  });

  test('delivers signed payloads, retries failures with backoff, and records the event log', async () => {
    await insertUsers([admin]);
    const created = await createEndpoint({ events: ['booking.created'] }).expect(httpStatus.CREATED);
    const webhookId = created.body.webhook.id;
    const { secret } = created.body;

    mode = 'fail';
    const emitted = await outboundWebhookService.emitEvent({
      type: 'booking.created',
      data: { bookingId: 'booking-1' },
    });
    expect(emitted.queued).toBe(1);

    const first = await outboundWebhookService.processDueDeliveries({ now: new Date(Date.now() + 1000) });
    expect(first).toMatchObject({ claimed: 1, delivered: 0, failed: 1, retrying: 1, deadLettered: 0 });
    const afterFirst = await OutboundWebhookDelivery.findOne({ eventId: emitted.eventId }).lean();
    expect(afterFirst.status).toBe('retrying');
    expect(afterFirst.attempts).toBe(1);
    expect(afterFirst.attemptsLog[0]).toMatchObject({ attempt: 1, statusCode: 500 });

    mode = 'ok';
    await OutboundWebhookDelivery.updateOne(
      { _id: afterFirst._id },
      { $set: { nextAttemptAt: new Date(Date.now() - 1000) } }
    );
    const second = await outboundWebhookService.processDueDeliveries({ now: new Date() });
    expect(second).toMatchObject({ claimed: 1, delivered: 1, failed: 0, retrying: 0, deadLettered: 0 });
    const delivered = await OutboundWebhookDelivery.findOne({ eventId: emitted.eventId }).lean();
    expect(delivered.status).toBe('delivered');
    expect(delivered.attempts).toBe(2);
    expect(delivered.attemptsLog).toHaveLength(2);
    expect(delivered.attemptsLog[1].statusCode).toBe(204);

    expect(received).toHaveLength(2);
    const lastRequest = received[1];
    expect(lastRequest.headers['x-webhook-id']).toBe(emitted.eventId);
    expect(lastRequest.headers['x-webhook-event']).toBe('booking.created');
    expect(lastRequest.headers['x-webhook-attempt']).toBe('2');
    expect(
      outboundWebhookService.verifySignature({
        secret,
        rawBody: lastRequest.body,
        signature: lastRequest.headers['x-webhook-signature'],
      })
    ).toBe(true);
    expect(
      outboundWebhookService.verifySignature({
        secret,
        rawBody: `${lastRequest.body}tampered`,
        signature: lastRequest.headers['x-webhook-signature'],
      })
    ).toBe(false);
    const payload = JSON.parse(lastRequest.body);
    expect(payload).toMatchObject({ id: emitted.eventId, type: 'booking.created', data: { bookingId: 'booking-1' } });

    const list = await request(app)
      .get('/v1/admin/outbound-webhooks/deliveries')
      .query({ eventType: 'booking.created', status: 'delivered' })
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(list.body.deliveries.totalResults).toBe(1);
    expect(list.body.deliveries.results[0]).toMatchObject({
      eventId: emitted.eventId,
      eventType: 'booking.created',
      status: 'delivered',
      webhook: { id: webhookId, name: 'Partner Events' },
    });

    const detail = await request(app)
      .get(`/v1/admin/outbound-webhooks/deliveries/${list.body.deliveries.results[0].id}`)
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(detail.body.delivery.attemptsLog).toHaveLength(2);
  });

  test('dead-letters inactive endpoints and supports manual retry', async () => {
    await insertUsers([admin]);
    const created = await createEndpoint({ events: ['payment.succeeded'] }).expect(httpStatus.CREATED);
    const webhookId = created.body.webhook.id;
    const emitted = await outboundWebhookService.emitEvent({
      type: 'payment.succeeded',
      data: { paymentId: 'payment-1', amountMinor: 100, currency: 'USD' },
    });
    await request(app)
      .patch(`/v1/admin/outbound-webhooks/${webhookId}`)
      .set(adminAuth)
      .send({ active: false })
      .expect(httpStatus.OK);
    const first = await outboundWebhookService.processDueDeliveries({ now: new Date(Date.now() + 1000) });
    expect(first).toMatchObject({ claimed: 1, delivered: 0, deadLettered: 1 });

    const dead = await OutboundWebhookDelivery.findOne({ eventId: emitted.eventId }).lean();
    expect(dead.status).toBe('dead_letter');
    expect(dead.lastError).toBe('Webhook endpoint is inactive');

    await request(app)
      .patch(`/v1/admin/outbound-webhooks/${webhookId}`)
      .set(adminAuth)
      .send({ active: true })
      .expect(httpStatus.OK);

    const retried = await request(app)
      .post(`/v1/admin/outbound-webhooks/deliveries/${dead._id}/retry`)
      .set(adminAuth)
      .expect(httpStatus.OK);
    expect(retried.body.delivery).toMatchObject({ status: 'pending', attempts: 0, nextAttemptAt: expect.any(String) });

    const second = await outboundWebhookService.processDueDeliveries({ now: new Date(Date.now() + 1000) });
    expect(second.delivered).toBe(1);
    const afterRetry = await OutboundWebhookDelivery.findOne({ eventId: emitted.eventId }).lean();
    expect(afterRetry.status).toBe('delivered');
    expect(received).toHaveLength(1);

    const events = await AuditEvent.find({ resourceType: 'outbound_webhook' }).lean();
    expect(events.map((event) => event.action)).toContain('outbound_webhook.delivery_retried');
  });

  test('deletes endpoints and their delivery log', async () => {
    await insertUsers([admin]);
    const created = await createEndpoint({ events: ['booking.created'] }).expect(httpStatus.CREATED);
    const webhookId = created.body.webhook.id;
    await outboundWebhookService.emitEvent({ type: 'booking.created', data: { bookingId: 'delete-me' } });
    await request(app).delete(`/v1/admin/outbound-webhooks/${webhookId}`).set(adminAuth).expect(httpStatus.NO_CONTENT);
    expect(await OutboundWebhook.countDocuments()).toBe(0);
    expect(await OutboundWebhookDelivery.countDocuments()).toBe(0);
    await request(app).get(`/v1/admin/outbound-webhooks/${webhookId}`).set(adminAuth).expect(httpStatus.NOT_FOUND);
  });
});
