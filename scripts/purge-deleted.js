/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { Attraction, Destination, Profile, Review, Tour, User } = require('../src/models');
const softDeleteService = require('../src/services/softDelete.service');
const { acquireLock, releaseLock } = require('../src/utils/jobLock');
const { recordJobSuccess, recordJobFailure } = require('../src/utils/jobHeartbeat');

const MODELS = {
  user: User,
  profile: Profile,
  attraction: Attraction,
  tour: Tour,
  destination: Destination,
  review: Review,
};
const TYPES = Object.keys(MODELS);

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });

  const lock = await acquireLock('purge-deleted', 15 * 60 * 1000);
  if (!lock) {
    console.log('Another purge run is active; skipping');
    await mongoose.disconnect();
    return;
  }

  const cutoff = new Date(Date.now() - config.softDelete.retentionDays * 24 * 60 * 60 * 1000);
  let purged = 0;
  let skipped = 0;

  try {
    await TYPES.reduce(
      (promise, type) =>
        promise.then(async () => {
          const docs = await MODELS[type]
            .find({ deletedAt: { $lte: cutoff } })
            .setOptions({ includeDeleted: true })
            .select('_id')
            .limit(100);
          await docs.reduce(
            (inner, doc) =>
              inner.then(async () => {
                try {
                  const result = await softDeleteService.purgeResource({
                    type,
                    id: doc._id,
                    actor: null,
                    requestId: 'cli:purge-deleted',
                    retentionDays: config.softDelete.retentionDays,
                  });
                  purged += result.purgedCount || 0;
                  if (result.anonymized) console.log(`Anonymized ${type} ${doc._id}`);
                } catch (error) {
                  skipped += 1;
                  if (error.statusCode !== 404) logger.warn(`Skipped ${type} ${doc._id}: ${error.message}`);
                }
              }),
            Promise.resolve()
          );
        }),
      Promise.resolve()
    );

    console.log(`Purge complete: purged=${purged}, skipped=${skipped}`);
    await recordJobSuccess('purge-deleted');
  } catch (error) {
    await recordJobFailure('purge-deleted', error).catch(() => {});
    throw error;
  } finally {
    await releaseLock(lock);
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Purge failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
