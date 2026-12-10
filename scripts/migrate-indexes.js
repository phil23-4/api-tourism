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

const migrate = async () => {
  await mongoose.connect(config.mongoose.url, { serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs });
  await dropLegacyIndexes();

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

  await Promise.all(Object.values(models).map((model) => model.init()));
  logger.info('Index migration complete');
  await mongoose.disconnect();
};

migrate().catch(async (error) => {
  logger.error('Index migration failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
