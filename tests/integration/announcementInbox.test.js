const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Announcement, AnnouncementDelivery, Notification, User } = require('../../src/models');
const announcementService = require('../../src/services/announcement.service');
const { insertUsers, admin, userOne, userTwo } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Announcement inbox', () => {
  test('creates receipts for the sent audience and keeps them independent of email delivery state', async () => {
    await insertUsers([admin, userOne, userTwo]);
    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.marketing': true } });

    const announcement = await announcementService.createAnnouncement({
      title: 'Important update',
      body: 'A controlled message for opted-in travellers.',
      audience: { roles: ['user'] },
      actor: admin,
    });
    await announcementService.sendAnnouncement({
      announcementId: announcement._id,
      confirm: true,
      actor: admin,
    });
    await announcementService.processDueAnnouncements();

    expect(await AnnouncementDelivery.countDocuments()).toBe(1);
    const notification = await Notification.findOne({ type: 'announcement' });
    expect(notification.status).toBe('pending');
    await Notification.updateOne({ _id: notification._id }, { $set: { status: 'failed' } });
    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.marketing': false } });

    const inbox = await request(app)
      .get('/v1/users/me/announcements')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(inbox.headers['cache-control']).toBe('private, no-store');
    expect(inbox.body.unreadCount).toBe(1);
    expect(inbox.body.results).toHaveLength(1);
    expect(inbox.body.results[0]).toMatchObject({
      announcementId: announcement._id.toString(),
      title: 'Important update',
      body: 'A controlled message for opted-in travellers.',
      readAt: null,
    });
    expect(inbox.body.results[0]).not.toHaveProperty('audience');
    expect(inbox.body.nextCursor).toBeNull();

    const emptyForOutsider = await request(app)
      .get('/v1/users/me/announcements')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.OK);
    expect(emptyForOutsider.body.results).toEqual([]);
    expect(emptyForOutsider.body.unreadCount).toBe(0);

    const read = await request(app)
      .post(`/v1/users/me/announcements/${announcement._id}/read`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(read.body.delivery.readAt).toBeTruthy();
    expect(read.body.unreadCount).toBe(0);

    const readAgain = await request(app)
      .post(`/v1/users/me/announcements/${announcement._id}/read`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(readAgain.body.delivery.readAt).toBe(read.body.delivery.readAt);
    expect(readAgain.body.unreadCount).toBe(0);

    const outsiderRead = await request(app)
      .post(`/v1/users/me/announcements/${announcement._id}/read`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(outsiderRead.body.errorCode).toBe('INBOX_ITEM_NOT_FOUND');
  });

  test('paginates with an opaque cursor and counts unread items across the inbox', async () => {
    await insertUsers([userOne]);
    const announcements = await Announcement.create([
      { title: 'Newest', body: 'Third body', status: 'sent' },
      { title: 'Middle', body: 'Second body', status: 'sent' },
      { title: 'Oldest', body: 'First body', status: 'sent' },
    ]);
    await AnnouncementDelivery.create([
      {
        announcement: announcements[0]._id,
        user: userOne._id,
        deliveredAt: new Date('2026-01-03T00:00:00.000Z'),
      },
      {
        announcement: announcements[1]._id,
        user: userOne._id,
        deliveredAt: new Date('2026-01-02T00:00:00.000Z'),
        readAt: new Date('2026-01-02T01:00:00.000Z'),
      },
      {
        announcement: announcements[2]._id,
        user: userOne._id,
        deliveredAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);

    const first = await request(app)
      .get('/v1/users/me/announcements')
      .query({ limit: 2 })
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(first.body.results.map((item) => item.title)).toEqual(['Newest', 'Middle']);
    expect(first.body.unreadCount).toBe(2);
    expect(typeof first.body.nextCursor).toBe('string');

    const second = await request(app)
      .get('/v1/users/me/announcements')
      .query({ limit: 2, cursor: first.body.nextCursor })
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(second.body.results.map((item) => item.title)).toEqual(['Oldest']);
    expect(second.body.nextCursor).toBeNull();
    expect(second.body.unreadCount).toBe(2);

    const invalid = await request(app)
      .get('/v1/users/me/announcements')
      .query({ cursor: 'not-a-valid-cursor' })
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(invalid.body.errorCode).toBe('INVALID_INBOX_CURSOR');

    await request(app).get('/v1/users/me/announcements').expect(httpStatus.UNAUTHORIZED);
  });

  test('does not create receipts for an unsent or cancelled announcement', async () => {
    await insertUsers([admin, userOne]);
    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.marketing': true } });
    const scheduled = await announcementService.createAnnouncement({
      title: 'Later',
      body: 'Not due yet.',
      audience: { roles: ['user'] },
      actor: admin,
    });
    await announcementService.sendAnnouncement({
      announcementId: scheduled._id,
      confirm: true,
      scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      actor: admin,
    });
    expect((await announcementService.processDueAnnouncements()).processed).toBe(0);
    expect(await AnnouncementDelivery.countDocuments()).toBe(0);

    const cancelled = await announcementService.createAnnouncement({
      title: 'Cancelled',
      body: 'Will not be sent.',
      audience: { roles: ['user'] },
      actor: admin,
    });
    await announcementService.sendAnnouncement({ announcementId: cancelled._id, confirm: true, actor: admin });
    await announcementService.cancelAnnouncement({ announcementId: cancelled._id, actor: admin });
    await announcementService.processDueAnnouncements();
    expect(await AnnouncementDelivery.countDocuments()).toBe(0);
    expect(await Announcement.countDocuments({ status: 'cancelled' })).toBe(1);
  });
});
