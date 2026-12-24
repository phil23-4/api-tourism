/* eslint-disable no-await-in-loop */
const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const {
  AuditEvent,
  Booking,
  Destination,
  Attraction,
  JobHeartbeat,
  JobLock,
  RestoreRequest,
  Review,
  Tour,
  TourDeparture,
} = require('../../src/models');
const { admin, adminTwo, userOne, insertUsers } = require('../fixtures/user.fixture');
const { adminAccessToken, adminTwoAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');
const softDeleteService = require('../../src/services/softDelete.service');
const bookingService = require('../../src/services/booking.service');
const bookingHoldExpiryService = require('../../src/services/bookingHoldExpiry.service');
const uploadService = require('../../src/services/upload.service');
const { deferred } = require('../utils/interleaving');

jest.setTimeout(30000);
setupTestDB();

const location = { type: 'Point', coordinates: [31.05, -17.83] };
const DAY_MS = 24 * 60 * 60 * 1000;
const adminActor = () => ({ id: admin._id.toString(), role: 'admin' });

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * DAY_MS);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const createTour = (overrides = {}) =>
  Tour.create({
    name: 'DATA-1 lifecycle tour',
    duration: 2,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to test data lifecycle safety.',
    startDates: [futureDate()],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
    ...overrides,
  });

const seedCascade = async () => {
  const destination = await Destination.create({
    name: 'DATA-1 Cascade Destination',
    summary: 'Cascade summary',
    location,
    createdBy: userOne._id,
  });
  const attraction = await Attraction.create({
    attractionName: 'DATA-1 Cascade Attraction',
    location,
    destination: destination._id,
    createdBy: userOne._id,
  });
  const tour = await createTour({ name: 'DATA-1 normal tour', attraction: attraction._id });
  const review = await Review.create({
    review: 'A DATA-1 cascade review',
    rating: 5,
    tour: tour._id,
    user: userOne._id,
    createdBy: userOne._id,
  });
  return { destination, attraction, tour, review };
};

const makePurgeable = async (review, actor = admin) => {
  const deleted = await softDeleteService.deleteResource({
    type: 'review',
    id: review._id,
    actor: actor && actor._id ? { id: actor._id.toString(), role: actor.role } : actor,
    reason: 'DATA-1 retention test',
    requestId: 'data1:delete-review',
  });
  await Review.updateOne(
    { _id: review._id },
    { $set: { deletedAt: new Date(Date.now() - (config.softDelete.retentionDays + 1) * DAY_MS) } }
  );
  return deleted;
};

const purgeReview = (review) =>
  softDeleteService.purgeResource({
    type: 'review',
    id: review._id,
    actor: adminActor(),
    requestId: 'data1:purge-review',
    retentionDays: config.softDelete.retentionDays,
  });

const createBooking = async (tour) => {
  const departureDate = tour.startDates[0].toISOString().slice(0, 10);
  const response = await request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .send({ tour: tour._id.toHexString(), departureDate, partySize: 2 })
    .expect(httpStatus.CREATED);
  return response.body.booking.id;
};

describe('DATA-1 soft-delete, purge, and restore safety', () => {
  test('a second purge worker cannot claim a record while the first purge holds it', async () => {
    await insertUsers([admin, userOne]);
    const { tour, review } = await seedCascade();
    await makePurgeable(review);

    const reached = deferred();
    const release = deferred();
    const removeAssets = jest.spyOn(uploadService, 'removeDocumentAssets').mockImplementationOnce(async () => {
      reached.resolve();
      await release.promise;
    });

    const first = purgeReview(review);
    await reached.promise;
    const second = await purgeReview(review).catch((error) => error);
    expect(second).toMatchObject({ statusCode: httpStatus.CONFLICT, errorCode: 'PURGE_CLAIM_CONFLICT' });

    release.resolve();
    await expect(first).resolves.toMatchObject({ purgedCount: 1 });
    removeAssets.mockRestore();
    expect(await Review.collection.findOne({ _id: review._id })).toBeNull();
    expect(await tour).toBeDefined();
  });

  test('a purge re-checks pending restore requests after claiming and releases its claim on conflict', async () => {
    await insertUsers([admin, userOne]);
    const { review } = await seedCascade();
    await makePurgeable(review);

    const originalFindOne = RestoreRequest.findOne;
    let calls = 0;
    const pendingLookup = jest.spyOn(RestoreRequest, 'findOne').mockImplementation(function findOne(...args) {
      calls += 1;
      if (calls === 2) {
        return Promise.resolve({ _id: new mongoose.Types.ObjectId(), status: 'pending' });
      }
      return originalFindOne.apply(this, args);
    });

    await expect(purgeReview(review)).rejects.toMatchObject({
      statusCode: httpStatus.CONFLICT,
      errorCode: 'PURGE_RESTORE_PENDING',
    });
    pendingLookup.mockRestore();

    const stored = await Review.findById(review._id).setOptions({ includeDeleted: true });
    expect(stored.deletedAt).toBeInstanceOf(Date);
    expect(stored.purgeClaimToken).toBeNull();
    expect(stored.purgeClaimExpiresAt).toBeNull();
    expect(await AuditEvent.countDocuments({ action: 'content.purged' })).toBe(0);
  });

  test('restore cannot win while a purge holds the record claim', async () => {
    await insertUsers([admin, userOne]);
    const { review } = await seedCascade();
    await makePurgeable(review);

    const reached = deferred();
    const release = deferred();
    const removeAssets = jest.spyOn(uploadService, 'removeDocumentAssets').mockImplementationOnce(async () => {
      reached.resolve();
      await release.promise;
    });

    const purge = purgeReview(review);
    await reached.promise;

    await expect(
      softDeleteService.restoreResource({
        request: { resourceType: 'review', resourceId: review._id },
        actor: adminActor(),
        requestId: 'data1:restore-race',
      })
    ).rejects.toMatchObject({ statusCode: httpStatus.CONFLICT, errorCode: 'PURGE_IN_PROGRESS' });

    release.resolve();
    await expect(purge).resolves.toMatchObject({ purgedCount: 1 });
    removeAssets.mockRestore();
    expect(await Review.collection.findOne({ _id: review._id })).toBeNull();
    expect(await AuditEvent.countDocuments({ action: 'content.restored' })).toBe(0);
  });

  test('two restore reviewers produce exactly one conditional decision', async () => {
    await insertUsers([admin, adminTwo, userOne]);
    const { review } = await seedCascade();
    const deleted = await softDeleteService.deleteResource({
      type: 'review',
      id: review._id,
      actor: adminActor(),
      reason: 'Data-1 reviewer race',
      requestId: 'data1:delete-review',
    });
    const pending = await RestoreRequest.create({
      resourceType: 'review',
      resourceId: review._id,
      requestedBy: userOne._id,
      reason: 'Two admins reviewing at once',
      deletionBatchId: deleted.batchId,
    });

    const [first, second] = await Promise.all([
      request(app)
        .patch(`/v1/restore-requests/${pending._id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ status: 'approved' }),
      request(app)
        .patch(`/v1/restore-requests/${pending._id}`)
        .set('Authorization', `Bearer ${adminTwoAccessToken}`)
        .send({ status: 'approved' }),
    ]);
    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([httpStatus.OK, httpStatus.CONFLICT]);
    expect(await AuditEvent.countDocuments({ action: 'restore.approved' })).toBe(1);
    expect((await RestoreRequest.findById(pending._id)).status).toBe('approved');
    expect((await Review.findById(review._id)).deletedAt).toBeNull();
  });

  test('restoring a review that conflicts with an active review returns an explicit conflict', async () => {
    await insertUsers([admin, userOne]);
    const { tour, review } = await seedCascade();
    const deleted = await softDeleteService.deleteResource({
      type: 'review',
      id: review._id,
      actor: adminActor(),
      reason: 'Data-1 restore conflict setup',
      requestId: 'data1:delete-review',
    });
    const pending = await RestoreRequest.create({
      resourceType: 'review',
      resourceId: review._id,
      requestedBy: userOne._id,
      reason: 'Restore the older review',
      deletionBatchId: deleted.batchId,
    });
    await Review.create({
      review: 'The active replacement review',
      rating: 4,
      tour: tour._id,
      user: userOne._id,
      createdBy: userOne._id,
    });

    const response = await request(app)
      .patch(`/v1/restore-requests/${pending._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'approved' })
      .expect(httpStatus.CONFLICT);
    expect(response.body.errorCode).toBe('REVIEW_RESTORE_CONFLICT');

    const oldReview = await Review.findById(review._id).setOptions({ includeDeleted: true });
    expect(oldReview.deletedAt).toBeInstanceOf(Date);
    expect((await RestoreRequest.findById(pending._id)).status).toBe('pending');
    expect(await AuditEvent.countDocuments({ action: 'restore.approved' })).toBe(0);
  });
});

describe('DATA-1 cascade tour collection', () => {
  test('attraction deletion cascades through normal and secret tours and their reviews', async () => {
    await insertUsers([admin, userOne]);
    const destination = await Destination.create({
      name: 'DATA-1 Secret Cascade Destination',
      summary: 'Cascade summary',
      location,
      createdBy: userOne._id,
    });
    const attraction = await Attraction.create({
      attractionName: 'DATA-1 Secret Cascade Attraction',
      location,
      destination: destination._id,
      createdBy: userOne._id,
    });
    const normalTour = await createTour({ name: 'DATA-1 normal cascade', attraction: attraction._id });
    const secretTour = await createTour({
      name: 'DATA-1 secret cascade',
      attraction: attraction._id,
      secretTour: true,
    });
    const normalReview = await Review.create({
      review: 'Normal tour cascade review',
      rating: 4,
      tour: normalTour._id,
      user: userOne._id,
    });
    const secretReview = await Review.create({
      review: 'Secret tour cascade review',
      rating: 5,
      tour: secretTour._id,
      user: userOne._id,
    });

    const deleted = await request(app)
      .delete(`/v1/attractions/${attraction._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);
    const batchId = deleted.headers['x-deletion-batch-id'];

    await Promise.all(
      [normalTour, secretTour].map(async (tour) => {
        const stored = await Tour.findById(tour._id).setOptions({ includeDeleted: true });
        expect(stored.deletedAt).toBeInstanceOf(Date);
        expect(stored.deletionBatchId).toBe(batchId);
      })
    );
    await Promise.all(
      [normalReview, secretReview].map(async (review) => {
        const stored = await Review.findById(review._id).setOptions({ includeDeleted: true });
        expect(stored.deletedAt).toBeInstanceOf(Date);
        expect(stored.deletionBatchId).toBe(batchId);
      })
    );
  });
});

describe('DATA-1 hold-expiry job', () => {
  test('a locked job run leaves the lock and heartbeat untouched', async () => {
    await JobLock.create({
      key: 'expire-booking-holds',
      owner: 'other-worker',
      expiresAt: new Date(Date.now() + 60 * 1000),
    });
    const outcome = await bookingHoldExpiryService.run();
    expect(outcome.acquired).toBe(false);
    expect(await JobHeartbeat.countDocuments({ name: 'expire-booking-holds' })).toBe(0);
  });

  test('failed expiry transactions are counted and retry after the capacity state is repaired', async () => {
    await insertUsers([admin, userOne]);
    const brokenTour = await createTour({ name: 'DATA-1 broken hold tour' });
    const healthyTour = await createTour({ name: 'DATA-1 healthy hold tour' });
    const brokenBookingId = await createBooking(brokenTour);
    const healthyBookingId = await createBooking(healthyTour);

    const brokenDeparture = await TourDeparture.findOne({ tour: brokenTour._id });
    await TourDeparture.updateOne({ _id: brokenDeparture._id }, { $set: { remaining: brokenDeparture.capacity } });
    await Booking.updateMany(
      { _id: { $in: [brokenBookingId, healthyBookingId] } },
      { $set: { holdExpiresAt: new Date(Date.now() - 60 * 1000) } }
    );

    const first = await bookingHoldExpiryService.run();
    expect(first.acquired).toBe(true);
    expect(first.result).toMatchObject({ checked: 2, expired: 1, succeeded: 1, failed: 1, stale: 0 });

    const failedBooking = await Booking.findById(brokenBookingId);
    expect(failedBooking).toMatchObject({ status: 'pending', capacityReleasedAt: null });
    const healthyBooking = await Booking.findById(healthyBookingId);
    expect(healthyBooking.status).toBe('cancelled');
    expect(healthyBooking.capacityReleasedAt).toBeInstanceOf(Date);
    expect((await TourDeparture.findById(brokenDeparture._id)).remaining).toBe(brokenDeparture.capacity);

    const failedHeartbeat = await JobHeartbeat.findOne({ name: 'expire-booking-holds' });
    expect(failedHeartbeat).toMatchObject({
      itemsChecked: 2,
      itemsSucceeded: 1,
      itemsFailed: 1,
      lastRunStatus: 'failed',
    });
    expect(failedHeartbeat.lastError).toContain('1 item(s) failed');

    await TourDeparture.updateOne(
      { _id: brokenDeparture._id },
      { $set: { remaining: brokenDeparture.capacity - failedBooking.partySize } }
    );
    const retry = await bookingHoldExpiryService.run();
    expect(retry.result).toMatchObject({ checked: 1, expired: 1, succeeded: 1, failed: 0 });

    const recoveredBooking = await Booking.findById(brokenBookingId);
    expect(recoveredBooking.status).toBe('cancelled');
    expect(recoveredBooking.capacityReleasedAt).toBeInstanceOf(Date);
    expect((await TourDeparture.findById(brokenDeparture._id)).remaining).toBe(brokenDeparture.capacity);
    const recoveredHeartbeat = await JobHeartbeat.findOne({ name: 'expire-booking-holds' });
    expect(recoveredHeartbeat).toMatchObject({ itemsChecked: 1, itemsSucceeded: 1, itemsFailed: 0 });
    expect(recoveredHeartbeat.lastRunStatus).toBe('succeeded');
    expect(recoveredHeartbeat.lastSuccessAt).toBeInstanceOf(Date);
  });

  test('an unexpected job error records a failed heartbeat before propagating', async () => {
    const failure = jest
      .spyOn(bookingService, 'expireHoldsDetailed')
      .mockRejectedValueOnce(new Error('hold expiry wiring failed'));
    await expect(bookingHoldExpiryService.run()).rejects.toThrow('hold expiry wiring failed');
    failure.mockRestore();

    const heartbeat = await JobHeartbeat.findOne({ name: 'expire-booking-holds' });
    expect(heartbeat).toMatchObject({ lastRunStatus: 'failed' });
    expect(heartbeat.lastError).toContain('hold expiry wiring failed');
    expect(await JobLock.countDocuments({ key: 'expire-booking-holds' })).toBe(0);
  });
});
