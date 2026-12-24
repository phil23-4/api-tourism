/* eslint-disable no-await-in-loop, no-restricted-syntax, no-param-reassign */
const config = require('../config/config');
const logger = require('../config/logger');
const { Attraction, DeletionBatch, Destination, Profile, Review, Tour, User } = require('../models');
const softDeleteService = require('./softDelete.service');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');

const MODELS = {
  user: User,
  profile: Profile,
  attraction: Attraction,
  tour: Tour,
  destination: Destination,
  review: Review,
};
const TYPES = Object.keys(MODELS);

const blankCounts = () => ({ claimed: 0, succeeded: 0, failed: 0, stale: 0, retrying: 0, deadLettered: 0 });

const remove = async (type, docs, stats, counts) => {
  for (const doc of docs) {
    assertLeaseWritable();
    counts.claimed += 1;
    try {
      await softDeleteService.deleteResource({
        type,
        id: doc._id,
        actor: null,
        reason: 'Reconciled orphaned child of a soft-deleted parent',
        requestId: 'worker:reconcile-soft-deletes',
      });
      counts.succeeded += 1;
      stats[type] = (stats[type] || 0) + 1;
    } catch (error) {
      if (error.statusCode === 404) {
        counts.stale += 1;
      } else {
        counts.failed += 1;
        logger.warn(`Unable to reconcile ${type} ${doc._id}: ${error.message}`);
      }
    }
  }
};

const retryBatches = async (stats, counts) => {
  const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
  const batches = await DeletionBatch.find({
    $or: [{ status: 'failed' }, { status: 'in_progress', createdAt: { $lt: staleBefore } }],
  }).sort({ createdAt: 1 });

  for (const batch of batches) {
    assertLeaseWritable();
    counts.claimed += 1;
    try {
      await softDeleteService.retryDeletionBatch(batch);
      stats.batches = (stats.batches || 0) + 1;
      counts.succeeded += 1;
    } catch (error) {
      counts.failed += 1;
      logger.warn(`Batch ${batch.batchId} retry failed: ${error.message}`);
    }
  }
};

const reconcileSoftDeletes = async () => {
  const stats = {};
  const counts = blankCounts();
  await retryBatches(stats, counts);

  const deletedDestinations = await Destination.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  for (const destination of deletedDestinations) {
    assertLeaseWritable();
    const attractions = await Attraction.find({ destination: destination._id, deletedAt: null });
    await remove('attraction', attractions, stats, counts);
  }

  const deletedAttractions = await Attraction.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  for (const attraction of deletedAttractions) {
    assertLeaseWritable();
    const tours = await Tour.find({ attraction: attraction._id, deletedAt: null }).setOptions({ includeDeleted: true });
    const reviews = await Review.find({ attraction: attraction._id, deletedAt: null });
    await remove('tour', tours, stats, counts);
    await remove('review', reviews, stats, counts);
  }

  const deletedTours = await Tour.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  for (const tour of deletedTours) {
    assertLeaseWritable();
    const reviews = await Review.find({ tour: tour._id, deletedAt: null });
    await remove('review', reviews, stats, counts);
  }

  const deletedUsers = await User.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  for (const user of deletedUsers) {
    assertLeaseWritable();
    const profiles = await Profile.find({ user: user._id, deletedAt: null });
    await remove('profile', profiles, stats, counts);
  }

  return { result: stats, counts };
};

const purgeDeleted = async () => {
  const cutoff = new Date(Date.now() - config.softDelete.retentionDays * 24 * 60 * 60 * 1000);
  const stats = { purged: 0, anonymized: 0, skipped: 0, failed: 0 };
  const counts = blankCounts();

  for (const type of TYPES) {
    assertLeaseWritable();
    const docs = await MODELS[type]
      .find({ deletedAt: { $lte: cutoff } })
      .setOptions({ includeDeleted: true })
      .select('_id')
      .limit(100);
    for (const doc of docs) {
      assertLeaseWritable();
      counts.claimed += 1;
      try {
        const result = await softDeleteService.purgeResource({
          type,
          id: doc._id,
          actor: null,
          requestId: 'worker:purge-deleted',
          retentionDays: config.softDelete.retentionDays,
        });
        stats.purged += result.purgedCount || 0;
        if (result.anonymized) stats.anonymized += 1;
        counts.succeeded += 1;
      } catch (error) {
        if (error.statusCode === 404) {
          stats.skipped += 1;
          counts.stale += 1;
        } else {
          stats.failed += 1;
          counts.failed += 1;
          logger.warn(`Skipped ${type} ${doc._id}: ${error.message}`);
        }
      }
    }
  }

  return { result: stats, counts };
};

module.exports = { reconcileSoftDeletes, purgeDeleted };
