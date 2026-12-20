const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const promoCodeSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    description: { type: String, trim: true, maxlength: 500, default: null },
    discountType: { type: String, enum: ['percentage', 'fixed'], required: true },
    value: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    minSpendMinor: { type: Number, default: 0, min: 0 },
    maxDiscountMinor: { type: Number, default: null, min: 1 },
    usageLimit: { type: Number, default: null, min: 1 },
    perUserLimit: { type: Number, default: null, min: 1 },
    firstBookingOnly: { type: Boolean, default: false },
    validFrom: { type: Date, default: null },
    validUntil: { type: Date, default: null },
    appliesToTours: [{ type: Schema.Types.ObjectId, ref: 'Tour' }],
    active: { type: Boolean, default: true, index: true },
    usedCount: { type: Number, default: 0, min: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

promoCodeSchema.plugin(toJSON);
promoCodeSchema.plugin(paginate);

promoCodeSchema.index({ active: 1, validFrom: 1, validUntil: 1 });

const PromoCode = mongoose.model('PromoCode', promoCodeSchema);
module.exports = PromoCode;
