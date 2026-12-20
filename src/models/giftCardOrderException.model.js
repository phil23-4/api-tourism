const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const giftCardOrderExceptionSchema = new Schema(
  {
    order: { type: Schema.Types.ObjectId, ref: 'GiftCardOrder', required: true, index: true },
    giftCard: { type: Schema.Types.ObjectId, ref: 'GiftCard', required: true, index: true },
    reversal: { type: Schema.Types.ObjectId, ref: 'GiftCardOrderReversal', required: true, unique: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true },
    kind: { type: String, enum: ['refund', 'chargeback'], required: true },
    providerReversalId: { type: String, required: true, maxlength: 200 },
    shortfallMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    resolution: { type: String, trim: true, maxlength: 1000, default: null },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

giftCardOrderExceptionSchema.plugin(toJSON);
giftCardOrderExceptionSchema.plugin(paginate);

giftCardOrderExceptionSchema.index({ status: 1, createdAt: -1 });
giftCardOrderExceptionSchema.index({ order: 1, createdAt: -1 });

const GiftCardOrderException = mongoose.model('GiftCardOrderException', giftCardOrderExceptionSchema);
module.exports = GiftCardOrderException;
