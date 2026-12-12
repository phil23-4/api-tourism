const mongoose = require('mongoose');
const slugify = require('slugify');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');
const softDelete = require('./plugins/softDelete.plugin');

const tourSchema = Schema(
  {
    name: {
      type: String,
      unique: true,
      trim: true,
      maxlength: [40, 'A tour name must be less than or equal to 40 characters'],
      minlength: [10, 'A tour name must not be less than 10 characters'],
    },
    slug: String,
    category: String,
    duration: {
      type: Number,
    },
    maxGroupSize: {
      type: Number,
    },
    difficulty: {
      type: String,
      enum: {
        values: ['easy', 'medium', 'difficult'],
        message: '{VALUE} is not supported! Difficulty is either: easy, medium, or hard',
      },
    },
    ratingsAverage: {
      type: Number,
      default: 0,
      min: [0, 'Rating must be above or equal to 0'],
      max: [5, 'Rating must be below 5.0'],
      set: (val) => Math.round(val * 10) / 10,
    },
    ratingsQuantity: {
      type: Number,
      default: 0,
    },
    price: {
      type: Number,
    },
    currency: {
      type: String,
      enum: ['USD', 'ZiG'],
      default: 'USD',
    },
    priceDiscount: {
      type: Number,
      validate: {
        validator(val) {
          // this only points to current doc on NEW document creation
          return val < this.price;
        },
        message: 'Discount price ({VALUE}) should be below regular price',
      },
    },
    summary: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    mainImage: {
      url: String,
      publicId: String,
    },
    images: [{ url: String, publicId: String, _id: false }],
    createdAt: {
      type: Date,
      default: Date.now(),
      select: false,
    },
    startDates: [Date],
    secretTour: {
      type: Boolean,
      default: false,
      select: false,
    },
    location: {
      // GeoJSON. No default type: a missing location must stay absent, not become a partial Point.
      type: {
        type: String,
        enum: ['Point'],
      },
      coordinates: [Number],
      address: String,
      description: String,
      day: Number,
      _id: false,
    },
    locations: [
      {
        type: {
          type: String,
          default: 'Point',
          enum: ['Point'],
        },
        coordinates: [Number],
        address: String,
        description: String,
        day: Number,
        _id: false,
      },
    ],
    guides: [
      {
        type: mongoose.Schema.ObjectId,
        ref: 'User',
      },
    ],
    attraction: { type: mongoose.Schema.ObjectId, ref: 'Attraction' },
  },
  { toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

// add plugin that converts mongoose to json
tourSchema.plugin(toJSON);
tourSchema.plugin(paginate);
tourSchema.plugin(softDelete);

tourSchema.index({ price: 1, ratingsAverage: -1 });
tourSchema.index({ slug: 1 });
tourSchema.index({ location: '2dsphere' });
tourSchema.virtual('durationWeeks').get(function () {
  return this.duration / 7;
});

// Virtual populate reviews for a tour
tourSchema.virtual('reviews', {
  ref: 'Review',
  foreignField: 'tour',
  localField: '_id',
  match: { deletedAt: null },
});

// DOCUMENT MIDDLEWARE: runs before .save() and .create()
tourSchema.pre('save', function () {
  this.slug = slugify(this.name, { lower: true });
});

/* tourSchema.pre("save", async function (next) {
  const guidesPromises = this.guides.map(async (id) => await User.findById(id));
  this.guides = await Promise.all(guidesPromises);
  next();
}); */

// QUERY MIDDLEWARE:
tourSchema.pre('countDocuments', function () {
  if (!this.getOptions().includeDeleted) this.where({ secretTour: { $ne: true } });
});

tourSchema.pre(/^find/, function () {
  if (!this.getOptions().includeDeleted) this.find({ secretTour: { $ne: true } });
  this.start = Date.now();
});

tourSchema.pre(/^find/, function () {
  this.populate({
    path: 'guides',
    select: '-__v -passwordChangedAt',
    match: { deletedAt: null },
  });
});

// AGGREGATION MIDDLEWARE:
/* tourSchema.pre("aggregate", function (next) {
  this.pipeline().unshift({ $match: { secretTour: { $ne: true } } });
  console.log(this);
  next();
}); */

const Tour = mongoose.model('Tour', tourSchema);

module.exports = Tour;
