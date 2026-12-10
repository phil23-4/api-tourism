/* eslint-disable prettier/prettier */
const mongoose = require('mongoose');
const Tour = require('./tour.model');
const Attraction = require('./attraction.model');

const { Schema } = mongoose;
// Plugins
const { toJSON, paginate } = require('./plugins');
const softDelete = require('./plugins/softDelete.plugin');

const reviewSchema = Schema(
  {
    review: {
      type: String,
      required: [true, 'Review cannot be empty!'],
    },
    rating: {
      type: Number,
      min: [1, 'Rating must be above 1.0'],
      max: [5, 'Rating must be below 5.0'],
      required: [true, 'Rating cannot be empty!'],
    },
    tour: {
      type: mongoose.Types.ObjectId,
      ref: 'Tour',
      // required: true,
    },
    attraction: {
      type: mongoose.Schema.ObjectId,
      ref: 'Attraction',
      // required: true,
    },
    user: {
      type: mongoose.Schema.ObjectId,
      ref: 'User',
      required: [true, 'Review must belong to a user.'],
    },
    authorSnapshot: {
      username: { type: String, trim: true },
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// add plugin that converts mongoose to json
reviewSchema.plugin(toJSON);
reviewSchema.plugin(paginate);
reviewSchema.plugin(softDelete);

reviewSchema.virtual('authorDisplay').get(function () {
  if (this.user && this.user.username) return this.user.username;
  if (this.authorSnapshot && this.authorSnapshot.username) return this.authorSnapshot.username;
  return 'Deleted user';
});

reviewSchema.index({ user: 1, tour: 1 }, { unique: true, partialFilterExpression: { tour: { $exists: true } } });
reviewSchema.index({ user: 1, attraction: 1 }, { unique: true, partialFilterExpression: { attraction: { $exists: true } } });
reviewSchema.index({ tour: 1 });
reviewSchema.index({ attraction: 1 });

reviewSchema.statics.calcAverageRatings = async function (tourId, attractionId) {
  const model = tourId ? Tour : Attraction;
  const id = tourId || attractionId;

  const stats = await this.aggregate([
    {
      $match: { [tourId ? 'tour' : 'attraction']: id, deletedAt: null },
    },
    {
      $group: {
        _id: null,
        nRating: { $sum: 1 },
        avgRating: { $avg: '$rating' },
      },
    },
  ]);
  // console.log(stats);

  if (stats.length > 0) {
    await model.findByIdAndUpdate(id, {
      ratingsQuantity: stats[0].nRating,
      ratingsAverage: stats[0].avgRating,
    });
  } else {
    await model.findByIdAndUpdate(id, {
      ratingsQuantity: 0,
      ratingsAverage: 4.5,
    });
  }
};
// QUERY MIDDLEWARE:
reviewSchema.pre(/^find/, function (next) {
  this.populate({ path: 'user', select: 'username' });
  next();
});

/**
 * @typedef Review
 */
const Review = mongoose.model('Review', reviewSchema);

module.exports = Review;
