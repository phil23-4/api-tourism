const request = require('supertest');
const httpStatus = require('http-status');
const config = require('../../src/config/config');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, Notification, Profile, Tour, UnsubscribeToken, User } = require('../../src/models');
const emailService = require('../../src/services/email.service');
const smsProvider = require('../../src/services/notifications/sms.provider');
const whatsappProvider = require('../../src/services/notifications/whatsapp.provider');
const notificationService = require('../../src/services/notification.service');
const { userOne, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createTour = () =>
  Tour.create({
    name: 'A notification test tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to exercise notification templates.',
    startDates: [new Date('2027-02-01T00:00:00.000Z')],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
  });

const book = (token, tourId) =>
  request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${token}`)
    .send({ tour: tourId, departureDate: '2027-02-01', partySize: 2 });

describe('Notification outbox', () => {
  let sendEmail;

  beforeEach(() => {
    sendEmail = jest.spyOn(emailService, 'sendEmail').mockResolvedValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('enqueues exactly one booking-created email and processes it once', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();

    const res = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);
    const notification = await Notification.findOne({ type: 'booking.created' });

    expect(notification.recipient).toBe(userOne.email);
    expect(notification.status).toBe('pending');
    expect(notification.attempts).toBe(0);
    expect(notification.booking.toString()).toBe(res.body.booking.id);
    expect(notification.dedupeKey).toContain(res.body.booking.id);

    const result = await notificationService.processPending();
    expect(result).toMatchObject({ sent: 1, processed: 1 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][1]).toContain('Booking received');

    const sent = await Notification.findById(notification._id);
    expect(sent.status).toBe('sent');
    expect(sent.sentAt).toBeTruthy();

    const second = await notificationService.processPending();
    expect(second).toMatchObject({ sent: 0, processed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  test('deduplicates the same booking event', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const res = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    await notificationService.enqueueBookingNotification(res.body.booking.id, 'booking.created');
    await notificationService.enqueueBookingNotification(res.body.booking.id, 'booking.created');

    expect(await Notification.countDocuments({ type: 'booking.created' })).toBe(1);
  });

  test('enqueues confirmed and cancelled events', async () => {
    await insertUsers([userOne, admin]);
    const tour = await createTour();
    const created = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/confirm`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(await Notification.countDocuments({ type: 'booking.confirmed' })).toBe(1);

    await request(app)
      .post(`/v1/bookings/${created.body.booking.id}/cancel`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reason: 'Plans changed' })
      .expect(httpStatus.OK);

    expect(await Notification.countDocuments({ type: 'booking.cancelled' })).toBe(1);
  });

  test('retries failures and moves exhausted notifications to the dead-letter state', async () => {
    const notification = await Notification.create({
      type: 'booking.created',
      recipient: 'traveller@example.com',
      template: 'booking.created',
      payload: {
        customerName: 'Traveller',
        tourName: 'Test tour',
        departureDate: '2027-02-01',
        partySize: 1,
        totalPriceMinor: 10000,
        currency: 'USD',
        reference: 'BK-TEST',
      },
      dedupeKey: 'test:retry',
      maxAttempts: 2,
      nextAttemptAt: new Date(Date.now() - 1000),
    });
    sendEmail.mockRejectedValue(new Error('SMTP unavailable'));

    const first = await notificationService.processPending();
    expect(first).toMatchObject({ retry: 1, failed: 0 });

    await Notification.updateOne({ _id: notification._id }, { $set: { nextAttemptAt: new Date(Date.now() - 1000) } });
    const second = await notificationService.processPending();
    expect(second).toMatchObject({ retry: 0, failed: 1 });

    const failed = await Notification.findById(notification._id);
    expect(failed.status).toBe('failed');
    expect(failed.attempts).toBe(2);
    expect(failed.lastError).toContain('SMTP unavailable');
  });

  test('recovers stale processing locks', async () => {
    const notification = await Notification.create({
      type: 'booking.created',
      recipient: 'traveller@example.com',
      template: 'booking.created',
      payload: { customerName: 'Traveller', tourName: 'Test tour', currency: 'USD', totalPriceMinor: 10000 },
      dedupeKey: 'test:stale',
      status: 'processing',
      lockedAt: new Date(Date.now() - 60 * 60 * 1000),
      attempts: 1,
    });

    const result = await notificationService.processPending();
    expect(result).toMatchObject({ sent: 1 });

    const sent = await Notification.findById(notification._id);
    expect(sent.status).toBe('sent');
  });

  test('schedules one reminder for a confirmed departure and marks the booking', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const now = new Date();
    const departureDate = new Date(now);
    departureDate.setUTCHours(0, 0, 0, 0);
    departureDate.setUTCDate(departureDate.getUTCDate() + 1);
    const booking = await Booking.create({
      user: userOne._id,
      tour: tour._id,
      departureDate,
      partySize: 2,
      unitPriceMinor: 10000,
      totalPriceMinor: 20000,
      currency: 'USD',
      status: 'confirmed',
      paymentStatus: 'paid',
      holdExpiresAt: null,
      cancellationPolicy: { freeCancellationHours: 48, refundPercentage: 100 },
    });

    const first = await notificationService.enqueueDueBookingNotifications({ now, reminderHours: 24 });
    expect(first).toMatchObject({ reminders: 1, reviewRequests: 0 });
    expect(await Notification.countDocuments({ type: 'booking.reminder' })).toBe(1);

    const updated = await Booking.findById(booking._id);
    expect(updated.reminderSentAt).toBeTruthy();

    const second = await notificationService.enqueueDueBookingNotifications({ now, reminderHours: 24 });
    expect(second.reminders).toBe(0);
    expect(await Notification.countDocuments({ type: 'booking.reminder' })).toBe(1);
  });

  test('schedules one review request after the completion delay', async () => {
    await insertUsers([userOne]);
    const tour = await createTour();
    const now = new Date();
    const booking = await Booking.create({
      user: userOne._id,
      tour: tour._id,
      departureDate: new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000),
      partySize: 2,
      unitPriceMinor: 10000,
      totalPriceMinor: 20000,
      currency: 'USD',
      status: 'completed',
      paymentStatus: 'paid',
      completedAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
      holdExpiresAt: null,
      cancellationPolicy: { freeCancellationHours: 48, refundPercentage: 100 },
    });

    const first = await notificationService.enqueueDueBookingNotifications({
      now,
      reminderHours: 24,
      reviewDelayHours: 24,
    });
    expect(first).toMatchObject({ reminders: 0, reviewRequests: 1 });
    const notification = await Notification.findOne({ type: 'booking.review_request' });
    expect(notification.payload.reviewUrl).toContain('/tours/');
    expect((await Booking.findById(booking._id)).reviewRequestedAt).toBeTruthy();

    const second = await notificationService.enqueueDueBookingNotifications({
      now,
      reminderHours: 24,
      reviewDelayHours: 24,
    });
    expect(second.reviewRequests).toBe(0);
    expect(await Notification.countDocuments({ type: 'booking.review_request' })).toBe(1);
  });

  test('returns and updates notification preferences', async () => {
    await insertUsers([userOne]);

    const initial = await request(app)
      .get('/v1/notifications/preferences')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);
    expect(initial.body.preferences).toEqual({
      bookingUpdates: true,
      reminders: true,
      reviewRequests: true,
      sms: false,
      whatsapp: false,
      marketing: false,
    });

    const updated = await request(app)
      .patch('/v1/notifications/preferences')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ reminders: false, marketing: true })
      .expect(httpStatus.OK);
    expect(updated.body.preferences.reminders).toBe(false);
    expect(updated.body.preferences.reviewRequests).toBe(true);
    expect(updated.body.preferences.marketing).toBe(true);

    const stored = await User.findById(userOne._id);
    expect(stored.notificationPreferences.reminders).toBe(false);
    expect(stored.notificationPreferences.marketing).toBe(true);
  });

  test('GET only confirms, POST consumes a short-lived single-use token, and invalid tokens are rejected', async () => {
    await insertUsers([userOne]);
    const token = notificationService.createUnsubscribeToken(userOne._id, 'reminders');

    const page = await request(app)
      .get(`/v1/notifications/unsubscribe?token=${encodeURIComponent(token)}`)
      .expect(httpStatus.OK);
    expect(page.text).toContain('Confirm unsubscribe');
    expect((await User.findById(userOne._id)).notificationPreferences.reminders).toBe(true);

    await request(app).post('/v1/notifications/unsubscribe').send({ token }).expect(httpStatus.OK);
    expect((await User.findById(userOne._id)).notificationPreferences.reminders).toBe(false);
    expect(await UnsubscribeToken.countDocuments({ user: userOne._id, scope: 'reminders', usedAt: { $ne: null } })).toBe(1);

    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.reminders': true } });
    const replay = await request(app).post('/v1/notifications/unsubscribe').send({ token }).expect(httpStatus.BAD_REQUEST);
    expect(replay.body.errorCode).toBe('INVALID_UNSUBSCRIBE_TOKEN');
    expect((await User.findById(userOne._id)).notificationPreferences.reminders).toBe(true);

    const invalidPage = await request(app)
      .get('/v1/notifications/unsubscribe?token=not-a-token')
      .expect(httpStatus.BAD_REQUEST);
    expect(invalidPage.body.errorCode).toBe('INVALID_UNSUBSCRIBE_TOKEN');
  });

  test('an expired unsubscribe token is rejected by the confirmation page', async () => {
    await insertUsers([userOne]);
    const old = Date.now() - (config.notifications.unsubscribeTokenMinutes + 1) * 60 * 1000;
    const token = notificationService.createUnsubscribeToken(userOne._id, 'reminders', old);
    const page = await request(app)
      .get(`/v1/notifications/unsubscribe?token=${encodeURIComponent(token)}`)
      .expect(httpStatus.BAD_REQUEST);
    expect(page.body.errorCode).toBe('INVALID_UNSUBSCRIBE_TOKEN');
    expect((await User.findById(userOne._id)).notificationPreferences.reminders).toBe(true);
  });

  test('skips a queued notification when the recipient has opted out', async () => {
    await insertUsers([userOne]);
    await User.updateOne({ _id: userOne._id }, { $set: { 'notificationPreferences.reminders': false } });
    const notification = await Notification.create({
      type: 'booking.reminder',
      recipient: userOne.email,
      user: userOne._id,
      template: 'booking.reminder',
      payload: { customerName: 'Traveller', tourName: 'Test tour', currency: 'USD', totalPriceMinor: 10000 },
      dedupeKey: 'test:opted-out',
      nextAttemptAt: new Date(Date.now() - 1000),
    });

    const result = await notificationService.processPending();
    expect(result).toMatchObject({ skipped: 1, sent: 0 });
    expect(sendEmail).not.toHaveBeenCalled();

    const skipped = await Notification.findById(notification._id);
    expect(skipped.status).toBe('skipped');
    expect(skipped.lastError).toBe('Recipient opted out');
  });

  test('enqueues and sends opted-in SMS and WhatsApp channels', async () => {
    config.notifications.sms.enabled = true;
    config.notifications.whatsapp.enabled = true;
    const sendSms = jest.spyOn(smsProvider, 'sendSms').mockResolvedValue({ provider: 'mock', id: 'sms-1' });
    const sendWhatsApp = jest.spyOn(whatsappProvider, 'sendWhatsApp').mockResolvedValue({ provider: 'mock', id: 'wa-1' });

    await insertUsers([userOne]);
    await Profile.create({
      user: userOne._id,
      contact_details: { phone: { mobile: '0771234567' } },
    });
    await request(app)
      .patch('/v1/notifications/preferences')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ sms: true, whatsapp: true })
      .expect(httpStatus.OK);

    const tour = await createTour();
    const booking = await book(userOneAccessToken, tour._id.toHexString()).expect(httpStatus.CREATED);

    expect(await Notification.countDocuments({ channel: 'email', type: 'booking.created' })).toBe(1);
    expect(await Notification.countDocuments({ channel: 'sms', type: 'booking.created' })).toBe(1);
    expect(await Notification.countDocuments({ channel: 'whatsapp', type: 'booking.created' })).toBe(1);

    const result = await notificationService.processPending();
    expect(result).toMatchObject({ sent: 3, processed: 3 });
    expect(sendSms).toHaveBeenCalledWith('0771234567', expect.stringContaining('Your booking has been received'));
    expect(sendWhatsApp).toHaveBeenCalledWith('0771234567', expect.stringContaining('Your booking has been received'));

    const sms = await Notification.findOne({ channel: 'sms', type: 'booking.created' });
    expect(sms.booking.toString()).toBe(booking.body.booking.id);
    expect(sms.dedupeKey).toContain(':sms');
  });
});
