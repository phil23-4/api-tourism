const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Notification, Tour } = require('../../src/models');
const emailService = require('../../src/services/email.service');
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
});
