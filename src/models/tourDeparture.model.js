const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON } = require('./plugins');

const tourDepartureSchema = new Schema(
  {
    tour: { type: Schema.Types.ObjectId, ref: 'Tour', required: true, index: true },
    date: { type: Date, required: true, index: true },
    capacity: { type: Number, required: true, min: 1 },
    remaining: { type: Number, required: true, min: 0 },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

tourDepartureSchema.plugin(toJSON);

tourDepartureSchema.index({ tour: 1, date: 1 }, { unique: true });
tourDepartureSchema.index({ date: 1, remaining: 1 });

tourDepartureSchema.virtual('booked').get(function () {
  return this.capacity - this.remaining;
});

const TourDeparture = mongoose.model('TourDeparture', tourDepartureSchema);
module.exports = TourDeparture;
