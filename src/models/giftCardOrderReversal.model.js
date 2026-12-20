const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const REVERSAL_STATUSES = ['pending', 'completed'];

const giftCardOrderReversalSchema = new Schema(
  {
    order: { type: Schema.Types.ObjectId, ref: 'GiftCardOrder', required: true, index: true },
    giftCard: { type: Schema.Types.ObjectId, ref: 'GiftCard', required: true, index: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true },
    kind: { type: String, enum: ['refund', 'chargeback'], required: true },
    providerReversalId: { type: String, required: true, maxlength: 200 },
    amountMinor: { type: Number, required: true, min: 1 },
    appliedMinor: { type: Number, default: 0, min: 0 },
    shortfallMinor: { type: Number, default: 0, min: 0 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    status: { type: String, enum: REVERSAL_STATUSES, default: 'pending', index: true },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

giftCardOrderReversalSchema.plugin(toJSON);
giftCardOrderReversalSchema.plugin(paginate);

giftCardOrderReversalSchema.index(
  { provider: 1, providerReversalId: 1 },
  { unique: true, name: 'gift_card_order_reversal_provider_unique' }
);
giftCardOrderReversalSchema.index({ order: 1, createdAt: -1 });
giftCardOrderReversalSchema.index({ status: 1, createdAt: 1 });

const GiftCardOrderReversal = mongoose.model('GiftCardOrderReversal', giftCardOrderReversalSchema);
module.exports = GiftCardOrderReversal;
module.exports.REVERSAL_STATUSES = REVERSAL_STATUSES;
