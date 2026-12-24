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
    status: {
      type: String,
      enum: ['published', 'flagged', 'hidden'],
      default: 'published',
      index: true,
    },
    reportedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    moderatedAt: { type: Date, default: null },
    idempotencyKey: { type: String, default: null, private: true },
    moderatedBy: { type: mongoose.Schema.ObjectId, ref: 'User', default: null },
    moderationReason: { type: String, default: null },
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

reviewSchema.index(
  { user: 1, tour: 1 },
  {
    name: 'review_user_tour_active_unique',
    unique: true,
    partialFilterExpression: { tour: { $exists: true }, deletedAt: null },
  }
);
reviewSchema.index(
  { user: 1, attraction: 1 },
  {
    name: 'review_user_attraction_active_unique',
    unique: true,
    partialFilterExpression: { attraction: { $exists: true }, deletedAt: null },
  }
);
reviewSchema.index(
  { user: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'review_user_idempotency_key_unique',
  }
);
reviewSchema.index({ tour: 1 });
reviewSchema.index({ attraction: 1 });

reviewSchema.statics.calcAverageRatings = async function (tourId, attractionId, session = null) {
  const model = tourId ? Tour : Attraction;
  const id = tourId || attractionId;

  const pipeline = this.aggregate([
    {
      // Moderation-hidden reviews stay in the database but do not count toward
      // the public rating cache until a moderator restores them.
      $match: { [tourId ? 'tour' : 'attraction']: id, deletedAt: null, status: { $ne: 'hidden' } },
    },
    {
      $group: {
        _id: null,
        nRating: { $sum: 1 },
        avgRating: { $avg: '$rating' },
      },
    },
  ]);
  if (session) pipeline.session(session);
  const stats = await pipeline;
  // console.log(stats);

  if (stats.length > 0) {
    await model
      .findByIdAndUpdate(id, {
        ratingsQuantity: stats[0].nRating,
        ratingsAverage: stats[0].avgRating,
      })
      .session(session);
  } else {
    await model
      .findByIdAndUpdate(id, {
        ratingsQuantity: 0,
        ratingsAverage: 0,
      })
      .session(session);
  }
};
// QUERY MIDDLEWARE:
reviewSchema.pre(/^find/, function () {
  this.populate({ path: 'user', select: 'username' });
});

/**
 * @typedef Review
 */
const Review = mongoose.model('Review', reviewSchema);

module.exports = Review;
