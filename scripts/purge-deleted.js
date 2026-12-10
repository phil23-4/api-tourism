/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { Attraction, Destination, Profile, Review, Tour, User } = require('../src/models');
const softDeleteService = require('../src/services/softDelete.service');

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

  const cutoff = new Date(Date.now() - config.softDelete.retentionDays * 24 * 60 * 60 * 1000);
  let purged = 0;
  let skipped = 0;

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
  await mongoose.disconnect();
};

run().catch(async (error) => {
  logger.error('Purge failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
