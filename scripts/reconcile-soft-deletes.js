/* eslint-disable no-param-reassign */
/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { Attraction, DeletionBatch, Destination, Profile, Review, Tour, User } = require('../src/models');
const softDeleteService = require('../src/services/softDelete.service');
const { acquireLock, releaseLock } = require('../src/utils/jobLock');
const { recordJobSuccess, recordJobFailure } = require('../src/utils/jobHeartbeat');

const remove = async (type, docs, stats) => {
  await docs.reduce(
    (promise, doc) =>
      promise.then(async () => {
        await softDeleteService.deleteResource({
          type,
          id: doc._id,
          actor: null,
          reason: 'Reconciled orphaned child of a soft-deleted parent',
          requestId: 'cli:reconcile-soft-deletes',
        });
        stats[type] = (stats[type] || 0) + 1;
      }),
    Promise.resolve()
  );
};

const retryBatches = async (stats) => {
  const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
  const batches = await DeletionBatch.find({
    $or: [{ status: 'failed' }, { status: 'in_progress', createdAt: { $lt: staleBefore } }],
  }).sort({ createdAt: 1 });

  await batches.reduce(
    (promise, batch) =>
      promise.then(async () => {
        try {
          await softDeleteService.retryDeletionBatch(batch);
          stats.batches = (stats.batches || 0) + 1;
        } catch (error) {
          logger.warn(`Batch ${batch.batchId} retry failed: ${error.message}`);
        }
      }),
    Promise.resolve()
  );
};

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });

  const lock = await acquireLock('reconcile-soft-deletes', 15 * 60 * 1000);
  if (!lock) {
    console.log('Another reconciliation run is active; skipping');
    await mongoose.disconnect();
    return;
  }

  const stats = {};
  try {
    await retryBatches(stats);

    const deletedDestinations = await Destination.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
    await deletedDestinations.reduce(
      (promise, destination) =>
        promise.then(async () => {
          const attractions = await Attraction.find({ destination: destination._id, deletedAt: null });
          await remove('attraction', attractions, stats);
        }),
      Promise.resolve()
    );

    const deletedAttractions = await Attraction.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
    await deletedAttractions.reduce(
      (promise, attraction) =>
        promise.then(async () => {
          const tours = await Tour.find({ attraction: attraction._id, deletedAt: null }).setOptions({
            includeDeleted: true,
          });
          const reviews = await Review.find({ attraction: attraction._id, deletedAt: null });
          await remove('tour', tours, stats);
          await remove('review', reviews, stats);
        }),
      Promise.resolve()
    );

    const deletedTours = await Tour.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
    await deletedTours.reduce(
      (promise, tour) =>
        promise.then(async () => {
          const reviews = await Review.find({ tour: tour._id, deletedAt: null });
          await remove('review', reviews, stats);
        }),
      Promise.resolve()
    );

    const deletedUsers = await User.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
    await deletedUsers.reduce(
      (promise, user) =>
        promise.then(async () => {
          const profiles = await Profile.find({ user: user._id, deletedAt: null });
          await remove('profile', profiles, stats);
        }),
      Promise.resolve()
    );

    console.log(`Reconciliation complete: ${JSON.stringify(stats)}`);
    await recordJobSuccess('reconcile-soft-deletes');
  } catch (error) {
    await recordJobFailure('reconcile-soft-deletes', error).catch(() => {});
    throw error;
  } finally {
    await releaseLock(lock);
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Reconciliation failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
