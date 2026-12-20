const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Notification } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Notification outbox inspection', () => {
  let pending;
  let failed;
  let sent;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    [pending, failed, sent] = await Notification.create([
      {
        type: 'booking.created',
        channel: 'email',
        recipient: userOne.email,
        template: 'booking.created',
        payload: { secret: 'pending payload' },
        dedupeKey: 'inspection:pending',
        user: userOne._id,
      },
      {
        type: 'support.reply',
        channel: 'sms',
        recipient: '+263771234567',
        template: 'support.reply',
        payload: { secret: 'failed payload' },
        dedupeKey: 'inspection:failed',
        status: 'failed',
        attempts: 5,
        lastError: 'Provider unavailable',
        user: userOne._id,
      },
      {
        type: 'support.reply',
        channel: 'email',
        recipient: userOne.email,
        template: 'support.reply',
        payload: { secret: 'sent payload' },
        dedupeKey: 'inspection:sent',
        status: 'sent',
        attempts: 1,
        sentAt: new Date(),
      },
    ]);
  });

  test('lists deliveries with filters, summary counts, and without payloads', async () => {
    const all = await request(app)
      .get('/v1/admin/notification-outbox')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(all.body.notifications.totalResults).toBe(3);
    expect(all.body.notifications.summary).toEqual({ pending: 1, failed: 1, sent: 1 });
    expect(all.body.notifications.results[0]).not.toHaveProperty('payload');

    const filtered = await request(app)
      .get('/v1/admin/notification-outbox')
      .query({ status: 'failed', channel: 'sms' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(filtered.body.notifications.totalResults).toBe(1);
    expect(filtered.body.notifications.results[0].id).toBe(failed._id.toHexString());
    // The summary ignores only the status filter, so it reflects the channel scope.
    expect(filtered.body.notifications.summary).toMatchObject({ failed: 1 });
  });

  test('returns delivery detail with error state, payload, and recipient linkage', async () => {
    const res = await request(app)
      .get(`/v1/admin/notification-outbox/${failed._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.notification).toMatchObject({
      id: failed._id.toHexString(),
      status: 'failed',
      attempts: 5,
      lastError: 'Provider unavailable',
      payload: { secret: 'failed payload' },
    });
    expect(res.body.notification.user).toMatchObject({ id: userOne._id.toHexString(), email: userOne.email });
  });

  test('requires read permission and returns 404 for an unknown notification', async () => {
    await request(app)
      .get('/v1/admin/notification-outbox')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .get('/v1/admin/notification-outbox/507f1f77bcf86cd799439011')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(pending).toBeDefined();
    expect(sent).toBeDefined();
  });

  test('requeues only failed deliveries and records the retry', async () => {
    const res = await request(app)
      .post(`/v1/admin/notification-outbox/${failed._id}/retry`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Provider recovered' })
      .expect(httpStatus.ACCEPTED);
    expect(res.body.notification).toMatchObject({
      id: failed._id.toHexString(),
      status: 'pending',
      retryCount: 1,
      lastError: null,
    });
    expect(res.body.notification.nextAttemptAt).toBeTruthy();
    expect(await AuditEvent.countDocuments({ action: 'notification.retried' })).toBe(1);

    const notRetryable = await request(app)
      .post(`/v1/admin/notification-outbox/${pending._id}/retry`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({})
      .expect(httpStatus.CONFLICT);
    expect(notRetryable.body.errorCode).toBe('NOTIFICATION_NOT_RETRYABLE');

    await request(app)
      .post(`/v1/admin/notification-outbox/${failed._id}/retry`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({})
      .expect(httpStatus.FORBIDDEN);
  });
});
