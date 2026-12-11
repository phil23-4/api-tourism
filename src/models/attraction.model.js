const mongoose = require('mongoose');
const slugify = require('slugify');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');
const softDelete = require('./plugins/softDelete.plugin');

const attractionSchema = Schema(
  {
    attractionName: {
      type: String,
      unique: true,
    },
    altName: {
      type: String,
    },
    category: String,
    slug: String,
    mainImage: {
      url: String,
      publicId: String,
    },
    images: [
      {
        url: String,
        publicId: String,
        _id: false,
      },
    ],
    summary: {
      type: String,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
    },
    destination: {
      type: mongoose.Schema.ObjectId,
      ref: 'Destination',
    },
    location: {
      // GeoJSON
      type: {
        type: String,
        default: 'Point',
        enum: ['Point'],
      },
      coordinates: [Number],
      name: String,
      address: String,
    },
    openingHours: String,
    highlightSpots: [
      {
        name: String,
        type: {
          type: String,
          default: 'Point',
          enum: ['Point'],
        },
        coordinates: [Number],
        image: [
          {
            url: String,
            publicId: String,
            _id: false,
          },
        ],
        description: String,
        _id: false,
      },
    ],
    isAccessibleForFree: {
      type: Boolean,
      default: false,
    },
    publicAccess: { type: Boolean, default: true },
    slogan: String,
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
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// add plugin that converts mongoose to json
attractionSchema.plugin(toJSON);
attractionSchema.plugin(paginate);
attractionSchema.plugin(softDelete);

attractionSchema.index({ slug: 1 });
attractionSchema.index({ location: '2dsphere' });

// Virtual populate
attractionSchema.virtual('reviews', {
  ref: 'Review',
  foreignField: 'attraction',
  localField: '_id',
  match: { deletedAt: null },
});

attractionSchema.virtual('tours', {
  ref: 'Tour',
  foreignField: 'attraction',
  localField: '_id',
  match: { deletedAt: null },
});

// DOCUMENT MIDDLEWARE: runs before .save() and .create() !.update()
attractionSchema.pre('save', function (next) {
  this.slug = slugify(this.attractionName, { lower: true });
  next();
});

// QUERY MIDDLEWARE:
attractionSchema.pre(/^find/, function (next) {
  if (!this.getOptions().includeDeleted) {
    this.populate({
      path: 'destination',
      select: 'name',
      match: { deletedAt: null },
    });
  }
  next();
});
/**
 * @typedef Attraction
 */
const Attraction = mongoose.model('Attraction', attractionSchema);
module.exports = Attraction;
