const Joi = require('joi');
const setupTestDB = require('../utils/setupTestDB');
const { BulkOperation, BulkOperationItem, Booking, JobHeartbeat, JobLock } = require('../../src/models');
const { acquireLock, renewLock, releaseLock, withLock } = require('../../src/utils/jobLock');
const { runWithLease } = require('../../src/utils/jobLeaseContext');
const { runJob } = require('../../src/services/workerJobs.service');
const bulkOperationService = require('../../src/services/bulkOperation.service');
const { registerAction, unregisterAction } = require('../../src/services/operations/actionRegistry');
const bookingHoldExpiryService = require('../../src/services/bookingHoldExpiry.service');
const { insertUsers, userOne } = require('../fixtures/user.fixture');

setupTestDB();

const registerTestAction = (key, executeItem) =>
  registerAction({
    key,
    resourceType: 'test_record',
    selectionSchema: Joi.object({ ids: Joi.array().items(Joi.string().min(1)).min(1).required() }),
    resolveItems: async ({ selection }) => selection.ids.map((resourceId) => ({ resourceId })),
    executeItem,
  });

const createOperation = (requestedBy, key, ids, overrides = {}) =>
  BulkOperation.create({
    action: key,
    resourceType: 'test_record',
    requestedBy,
    selection: { ids },
    options: {},
    status: 'queued',
    totalItems: ids.length,
    ...overrides,
  });

describe('OPS-2 worker leases and job accounting', () => {
  afterEach(() => {
    unregisterAction('ops2.recover');
    unregisterAction('ops2.partial');
  });

  test('renews a live lease, fences the former holder after expiry, and never steals a live lease', async () => {
    const renewed = await withLock('ops2:renew', 300, async (lease) => {
      const before = lease.expiresAt.getTime();
      await new Promise((resolve) => setTimeout(resolve, 550));
      expect(lease.isHeld()).toBe(true);
      expect(lease.expiresAt.getTime()).toBeGreaterThan(before);
      return lease.fencingToken;
    });
    expect(renewed.acquired).toBe(true);
    expect(renewed.result).toBeGreaterThanOrEqual(1);

    const first = await acquireLock('ops2:fence', 30);
    await new Promise((resolve) => setTimeout(resolve, 70));
    expect(first.isHeld()).toBe(false);
    const second = await acquireLock('ops2:fence', 1000);
    expect(second.fencingToken).toBeGreaterThan(first.fencingToken);
    expect(await renewLock(first, 1000)).toBe(false);

    await expect(
      runWithLease(first, async () => {
        await Booking.updateOne({}, { $set: { status: 'cancelled' } });
      })
    ).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' });
    expect(await Booking.countDocuments({ status: 'cancelled' })).toBe(0);
    await releaseLock(first);
    expect(await JobLock.countDocuments({ key: 'ops2:fence' })).toBe(1);
    await releaseLock(second);
    expect(await JobLock.countDocuments({ key: 'ops2:fence' })).toBe(0);
  });

  test('reclaims an expired job lease left behind by a killed worker', async () => {
    await JobLock.create({
      key: 'expire-booking-holds',
      owner: 'killed-worker',
      fencingToken: 4,
      expiresAt: new Date(Date.now() - 1000),
    });
    const outcome = await bookingHoldExpiryService.run();
    expect(outcome.acquired).toBe(true);
    expect(await JobLock.countDocuments({ key: 'expire-booking-holds' })).toBe(0);
    expect(await JobHeartbeat.findOne({ name: 'expire-booking-holds' })).toMatchObject({
      itemsClaimed: 0,
      itemsRetrying: 0,
      itemsDeadLettered: 0,
      lastRunStatus: 'succeeded',
    });
  });

  test('recovers a running bulk operation and its in-flight item from a crashed holder', async () => {
    await insertUsers([userOne]);
    registerTestAction('ops2:recover', async ({ item }) => ({ handled: item.resourceId }));
    const operation = await createOperation(userOne._id, 'ops2:recover', ['stale-item'], {
      status: 'running',
      attempts: 1,
      leaseOwner: 'crashed-worker',
      leaseExpiresAt: new Date(Date.now() - 1000),
      startedAt: new Date(Date.now() - 2000),
    });
    await BulkOperationItem.create({
      bulkOperation: operation._id,
      resourceType: 'test_record',
      resourceId: 'stale-item',
      status: 'running',
      attempts: 1,
      startedAt: new Date(Date.now() - 2000),
    });

    const outcome = await bulkOperationService.processQueued();
    expect(outcome).toMatchObject({ started: 1, reclaimed: 1, reclaimedItems: 1, completed: 1 });
    expect(await BulkOperation.findById(operation._id)).toMatchObject({
      status: 'completed',
      attempts: 2,
      succeededItems: 1,
      leaseOwner: null,
    });
    const item = await BulkOperationItem.findOne({ bulkOperation: operation._id, resourceId: 'stale-item' });
    expect(item).toMatchObject({ status: 'succeeded', attempts: 2 });
  });

  test('a run with partial item failures records failed and dead-letter counts, not clean success', async () => {
    await insertUsers([userOne]);
    registerTestAction('ops2:partial', async ({ item }) => {
      if (item.resourceId === 'bad') throw new Error('Simulated item failure');
      return { handled: item.resourceId };
    });
    const operation = await createOperation(userOne._id, 'ops2:partial', ['good', 'bad']);
    await BulkOperationItem.create([
      { bulkOperation: operation._id, resourceType: 'test_record', resourceId: 'good', status: 'pending' },
      { bulkOperation: operation._id, resourceType: 'test_record', resourceId: 'bad', status: 'pending' },
    ]);

    const outcome = await runJob('operations:process');
    expect(outcome.acquired).toBe(true);
    expect(outcome.counts).toMatchObject({ claimed: 1, succeeded: 0, failed: 1, deadLettered: 1 });
    expect(await BulkOperation.findById(operation._id)).toMatchObject({ status: 'partially_failed' });
    expect(await JobHeartbeat.findOne({ name: 'operations:process' })).toMatchObject({
      itemsClaimed: 1,
      itemsSucceeded: 0,
      itemsFailed: 1,
      itemsRetrying: 0,
      itemsDeadLettered: 1,
      lastRunStatus: 'failed',
      lastSuccessAt: null,
    });
  });

  test('a held lease makes a worker skip without creating a heartbeat', async () => {
    await JobLock.create({
      key: 'expire-booking-holds',
      owner: 'other-worker',
      expiresAt: new Date(Date.now() + 60 * 1000),
    });
    const outcome = await runJob('expire-booking-holds');
    expect(outcome.acquired).toBe(false);
    expect(await JobHeartbeat.countDocuments({ name: 'expire-booking-holds' })).toBe(0);
  });
});
