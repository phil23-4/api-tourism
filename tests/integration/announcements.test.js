const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Announcement, AuditEvent, Notification, User } = require('../../src/models');
const announcementService = require('../../src/services/announcement.service');
const { insertUsers, admin, userOne, userTwo } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createAnnouncement = (overrides = {}) =>
  request(app)
    .post('/v1/admin/announcements')
    .set('Authorization', `Bearer ${adminAccessToken}`)
    .send({
      title: 'Important update',
      body: 'A controlled message for opted-in travellers.',
      audience: { roles: ['user'] },
      ...overrides,
    });

describe('Announcements', () => {
  beforeEach(async () => {
    await insertUsers([admin, userOne, userTwo]);
    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.marketing': true } });
  });

  test('previews the opted-in audience and queues one notification per recipient', async () => {
    const created = await createAnnouncement().expect(httpStatus.CREATED);
    expect(created.body.announcement).toMatchObject({ status: 'draft', title: 'Important update' });
    const announcementId = created.body.announcement.id;

    const preview = await request(app)
      .get(`/v1/admin/announcements/${announcementId}/preview`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(preview.body.preview).toMatchObject({
      estimatedRecipients: 1,
      sampleRecipients: [{ id: userOne._id.toHexString(), email: userOne.email }],
      rendered: { subject: 'Important update', source: 'code' },
    });

    const sent = await request(app)
      .post(`/v1/admin/announcements/${announcementId}/send`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ confirm: true })
      .expect(httpStatus.ACCEPTED);
    expect(sent.body.announcement.status).toBe('scheduled');

    const outcome = await announcementService.processDueAnnouncements();
    expect(outcome).toMatchObject({ processed: 1, sent: 1, failed: 0 });
    const announcement = await Announcement.findById(announcementId);
    expect(announcement).toMatchObject({ status: 'sent', recipientCount: 1, queuedCount: 1 });
    expect(announcement.sentAt).toBeTruthy();

    const notifications = await Notification.find({ type: 'announcement' });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      recipient: userOne.email,
      template: 'announcement',
      status: 'pending',
      respectPreferences: true,
    });
    expect(notifications[0].dedupeKey).toContain(announcementId);
    expect(await AuditEvent.countDocuments({ action: 'announcement.sent' })).toBe(1);
  });

  test('requires explicit confirmation, supports scheduling, and cancels queued sends', async () => {
    const created = await createAnnouncement({
      title: 'Scheduled update',
      body: 'This should be scheduled.',
      audience: { roles: ['user'] },
    }).expect(httpStatus.CREATED);
    const announcementId = created.body.announcement.id;

    const unconfirmed = await request(app)
      .post(`/v1/admin/announcements/${announcementId}/send`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ confirm: false })
      .expect(httpStatus.BAD_REQUEST);
    expect(unconfirmed.body.errorCode).toBe('ANNOUNCEMENT_CONFIRM_REQUIRED');

    const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const scheduled = await request(app)
      .post(`/v1/admin/announcements/${announcementId}/send`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ confirm: true, scheduledAt: future })
      .expect(httpStatus.ACCEPTED);
    expect(scheduled.body.announcement).toMatchObject({ status: 'scheduled', scheduledAt: future });
    const early = await announcementService.processDueAnnouncements();
    expect(early.processed).toBe(0);

    const cancelled = await request(app)
      .post(`/v1/admin/announcements/${announcementId}/cancel`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(cancelled.body.announcement.status).toBe('cancelled');
    expect(await Notification.countDocuments({ type: 'announcement' })).toBe(0);
    expect(await AuditEvent.countDocuments({ action: 'announcement.cancelled' })).toBe(1);
  });

  test('requires announcement permission', async () => {
    await request(app)
      .get('/v1/admin/announcements')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .post('/v1/admin/announcements')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ title: 'Nope', body: 'Nope' })
      .expect(httpStatus.FORBIDDEN);
  });
});
