/* eslint-disable no-restricted-syntax, no-await-in-loop */
const { Attraction, Review, Tour } = require('../models');

// Keep this identical to the rating model setter so a healthy cache is not
// rewritten on every reconciliation run.
const roundAverage = (value) => Math.round((Number(value) || 0) * 10) / 10;

const aggregateRatingStats = async (field) => {
  const rows = await Review.aggregate([
    {
      $match: {
        [field]: { $exists: true, $ne: null },
        deletedAt: null,
        status: { $ne: 'hidden' },
      },
    },
    {
      $group: {
        _id: `$${field}`,
        ratingsQuantity: { $sum: 1 },
        ratingsAverage: { $avg: '$rating' },
      },
    },
  ]);
  return new Map(
    rows.map((row) => [
      String(row._id),
      {
        ratingsQuantity: row.ratingsQuantity,
        ratingsAverage: roundAverage(row.ratingsAverage),
      },
    ])
  );
};

const reconcileModel = async (Model, stats, { batchSize }) => {
  let checked = 0;
  let corrected = 0;
  let pendingOps = [];

  const flush = async () => {
    if (!pendingOps.length) return;
    const ops = pendingOps;
    pendingOps = [];
    await Model.collection.bulkWrite(ops, { ordered: false });
  };

  const cursor = Model.find({}, { ratingsQuantity: 1, ratingsAverage: 1 }).lean().cursor();
  for await (const doc of cursor) {
    checked += 1;
    const expected = stats.get(String(doc._id)) || { ratingsQuantity: 0, ratingsAverage: 0 };
    const currentQuantity = Number(doc.ratingsQuantity) || 0;
    const currentAverage = Number(doc.ratingsAverage) || 0;
    const drifted =
      currentQuantity !== expected.ratingsQuantity || Math.abs(currentAverage - expected.ratingsAverage) > 1e-9;
    if (drifted) {
      corrected += 1;
      pendingOps.push({
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              ratingsQuantity: expected.ratingsQuantity,
              ratingsAverage: expected.ratingsAverage,
            },
          },
        },
      });
      if (pendingOps.length >= batchSize) await flush();
    }
  }
  await flush();
  return { checked, corrected };
};

/**
 * Recompute the cached rating aggregates on every Tour and Attraction from the
 * visible, non-deleted reviews. Returns counts of documents checked/corrected.
 */
const reconcileRatingCaches = async ({ batchSize = 500 } = {}) => {
  const size = Number.isInteger(batchSize) && batchSize > 0 ? batchSize : 500;
  const [tourStats, attractionStats] = await Promise.all([aggregateRatingStats('tour'), aggregateRatingStats('attraction')]);
  const tours = await reconcileModel(Tour, tourStats, { batchSize: size });
  const attractions = await reconcileModel(Attraction, attractionStats, { batchSize: size });
  return {
    toursChecked: tours.checked,
    toursCorrected: tours.corrected,
    attractionsChecked: attractions.checked,
    attractionsCorrected: attractions.corrected,
    checked: tours.checked + attractions.checked,
    corrected: tours.corrected + attractions.corrected,
  };
};

module.exports = { aggregateRatingStats, reconcileModel, reconcileRatingCaches, roundAverage };
