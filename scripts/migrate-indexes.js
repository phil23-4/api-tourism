/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const models = require('../src/models');
const logger = require('../src/config/logger');

const LEGACY_INDEXES = [
  ['tours', 'startLocation_2dsphere'],
  ['reviews', 'tour_1_attraction_1'],
  ['attractions', 'attractionName_1_destination_1_review_1'],
];

const LEGACY_REVIEW_UNIQUE_INDEXES = ['user_1_tour_1', 'user_1_attraction_1'];
const REVIEW_ACTIVE_UNIQUE_INDEXES = ['review_user_tour_active_unique', 'review_user_attraction_active_unique'];

const duplicateReviews = async (targetField) => {
  const rows = await mongoose.connection.db
    .collection('reviews')
    .aggregate([
      { $match: { [targetField]: { $exists: true, $ne: null }, deletedAt: null } },
      { $group: { _id: { user: '$user', target: `$${targetField}` }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 20 },
    ])
    .toArray();
  return rows;
};

const assertNoDuplicateReviews = async () => {
  const [tourDuplicates, attractionDuplicates] = await Promise.all([
    duplicateReviews('tour'),
    duplicateReviews('attraction'),
  ]);
  if (tourDuplicates.length || attractionDuplicates.length) {
    throw new Error(
      `Duplicate active user/target reviews found (tour=${tourDuplicates.length}, attraction=${attractionDuplicates.length}). Resolve duplicates before building the unique review indexes.`
    );
  }
};

const listReviewIndexes = async () => {
  try {
    return await mongoose.connection.db.collection('reviews').indexes();
  } catch (error) {
    if (error.code === 26 || error.codeName === 'NamespaceNotFound') return [];
    throw error;
  }
};

const migrateReviewUniqueness = async ({ dryRun = false } = {}) => {
  await assertNoDuplicateReviews();
  const before = await listReviewIndexes();
  const oldIndexes = before.map((index) => index.name).filter((name) => LEGACY_REVIEW_UNIQUE_INDEXES.includes(name));
  const missingNew = REVIEW_ACTIVE_UNIQUE_INDEXES.filter(
    (name) => !before.some((index) => index.name === name && index.unique === true)
  );

  if (dryRun) {
    return {
      dryRun: true,
      newReviewIndexesToCreate: missingNew,
      legacyReviewIndexesToDrop: oldIndexes,
    };
  }

  // Build the less-restrictive active-only indexes before dropping the old
  // all-documents unique indexes, so uniqueness never has an unprotected gap.
  await models.Review.createIndexes();
  const afterCreate = await listReviewIndexes();
  const missingAfterCreate = REVIEW_ACTIVE_UNIQUE_INDEXES.filter(
    (name) => !afterCreate.some((index) => index.name === name && index.unique === true)
  );
  if (missingAfterCreate.length) {
    throw new Error(`Active review unique indexes were not created: ${missingAfterCreate.join(', ')}`);
  }

  const drop = await Promise.all(
    oldIndexes.map(async (name) => {
      await mongoose.connection.db.collection('reviews').dropIndex(name);
      console.log(`Dropped superseded review index reviews.${name}`);
      return name;
    })
  );
  return {
    dryRun: false,
    newReviewIndexesCreated: missingNew,
    legacyReviewIndexesDropped: drop,
  };
};

const dropLegacyIndexes = async () => {
  await Promise.all(
    LEGACY_INDEXES.map(async ([collectionName, indexName]) => {
      const collection = mongoose.connection.db.collection(collectionName);
      const indexes = await collection.indexes();
      if (!indexes.some((index) => index.name === indexName)) return;
      await collection.dropIndex(indexName);
      console.log(`Dropped legacy index ${collectionName}.${indexName}`);
    })
  );
};

const migrate = async ({ dryRun = false } = {}) => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
    autoIndex: false,
  });
  try {
    const reviewMigration = await migrateReviewUniqueness({ dryRun });
    if (dryRun) {
      console.log(JSON.stringify(reviewMigration, null, 2));
      return reviewMigration;
    }

    // Older Tour documents could have been written with a partial location
    // ({ type: 'Point' } without coordinates), which blocks a 2dsphere index.
    const repair = await mongoose.connection.db
      .collection('tours')
      .updateMany({ location: { $exists: true }, 'location.coordinates': { $exists: false } }, { $unset: { location: '' } });
    if (repair.modifiedCount) console.log(`Removed invalid partial tour locations: ${repair.modifiedCount}`);

    const auditExpiry = await mongoose.connection.db
      .collection('auditevents')
      .updateMany({ $or: [{ expireAt: null }, { expireAt: { $exists: false } }] }, [
        {
          $set: {
            expireAt: {
              $add: ['$createdAt', config.softDelete.auditRetentionDays * 24 * 60 * 60 * 1000],
            },
          },
        },
      ]);
    if (auditExpiry.modifiedCount) console.log(`Backfilled audit expiry: ${auditExpiry.modifiedCount}`);

    await dropLegacyIndexes();
    await Promise.all(Object.values(models).map((model) => model.init()));
    await Promise.all(Object.values(models).map((model) => model.createIndexes()));
    logger.info('Index migration complete');
    return reviewMigration;
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  migrate({ dryRun: process.argv.includes('--dry-run') }).catch(async (error) => {
    logger.error('Index migration failed', { stack: error.stack });
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = {
  migrate,
  migrateReviewUniqueness,
  assertNoDuplicateReviews,
  dropLegacyIndexes,
  LEGACY_REVIEW_UNIQUE_INDEXES,
  REVIEW_ACTIVE_UNIQUE_INDEXES,
};
