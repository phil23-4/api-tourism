const mongoose = require('mongoose');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');
const { toJSON, paginate } = require('./plugins');

const { Schema } = mongoose;

const itineraryItemSchema = new Schema(
  {
    targetType: { type: String, enum: DISCOVERY_TARGET_TYPES, required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    day: { type: Number, min: 1, max: 60, default: null },
    order: { type: Number, min: 0, max: 1000, default: 0 },
    note: { type: String, trim: true, maxlength: 500, default: null },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const itinerarySchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    nameKey: { type: String, required: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    items: { type: [itineraryItemSchema], default: [] },
  },
  { timestamps: true }
);

itinerarySchema.plugin(toJSON);
itinerarySchema.plugin(paginate);

itinerarySchema.index({ user: 1, nameKey: 1 }, { unique: true, name: 'itinerary_user_name_unique' });
itinerarySchema.index({ user: 1, updatedAt: -1, _id: -1 });

const Itinerary = mongoose.model('Itinerary', itinerarySchema);
module.exports = Itinerary;
