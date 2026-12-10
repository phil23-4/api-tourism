const { Attraction } = require('../models');

/**
 * Retrieves statistics for attractions with an average rating of 4.5 or higher.
 * Create an Aggregation pipeline which calculates attraction statistics
 *
 * The statistics include:
 * - Number of attractions
 * - Number of tours
 * - Number of ratings
 * - Average rating
 * - Destination name
 *
 * The results are sorted by average rating in ascending order.
 *
 * @returns {Promise<Array<Object>>} A promise that resolves to an array of objects containing attraction statistics.
 */
const getAttractionStats = async () => {
  const stats = await Attraction.aggregate([
    {
      $match: {
        deletedAt: null,
        ratingsAverage: {
          $gte: 4.5,
        },
      },
    },
    {
      $lookup: {
        from: 'tours',
        let: { attractionId: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$attraction', '$$attractionId'] },
              secretTour: { $ne: true },
              deletedAt: null,
            },
          },
          { $count: 'count' },
        ],
        as: 'tourCounts',
      },
    },
    {
      $addFields: {
        tourCount: { $ifNull: [{ $arrayElemAt: ['$tourCounts.count', 0] }, 0] },
      },
    },
    {
      $group: {
        _id: '$destination',
        numberOfAttractions: { $sum: 1 },
        numberOfTours: { $sum: '$tourCount' },
        numberOfRatings: { $sum: '$ratingsQuantity' },
        averageRating: { $avg: '$ratingsAverage' },
      },
    },
    {
      $lookup: {
        from: 'destinations',
        localField: '_id',
        foreignField: '_id',
        as: 'destination',
      },
    },
    {
      $unwind: {
        path: '$destination',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        _id: 0,
        'Number of attractions': '$numberOfAttractions',
        'Number of tours': '$numberOfTours',
        'Number of Ratings': '$numberOfRatings',
        'Average Rating': { $round: ['$averageRating', 1] },
        Destination: { name: '$destination.name' },
      },
    },
    {
      $sort: {
        'Average Rating': 1,
      },
    },
  ]);
  return stats;
};

module.exports = { getAttractionStats };
