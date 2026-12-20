const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const promoRedemptionSchema = new Schema(
  {
    promoCode: { type: Schema.Types.ObjectId, ref: 'PromoCode', required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    discountMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    status: { type: String, enum: ['reserved', 'applied', 'released'], default: 'reserved', index: true },
    appliedAt: { type: Date, default: null },
    releasedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

promoRedemptionSchema.plugin(toJSON);
promoRedemptionSchema.plugin(paginate);

promoRedemptionSchema.index({ promoCode: 1, status: 1 });
promoRedemptionSchema.index({ user: 1, status: 1 });

const PromoRedemption = mongoose.model('PromoRedemption', promoRedemptionSchema);
module.exports = PromoRedemption;
