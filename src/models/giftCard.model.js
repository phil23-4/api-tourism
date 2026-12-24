const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const giftCardSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    initialAmountMinor: { type: Number, required: true, min: 1 },
    balanceMinor: { type: Number, required: true, min: 0 },
    version: { type: Number, default: 0, min: 0 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    status: { type: String, enum: ['active', 'depleted', 'void', 'expired'], default: 'active', index: true },
    recipientName: { type: String, trim: true, maxlength: 200, default: null },
    recipientEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: null },
    purchaserName: { type: String, trim: true, maxlength: 200, default: null },
    purchaserEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: null },
    issuedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    expiresAt: { type: Date, default: null, index: true },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    sourceOrder: { type: Schema.Types.ObjectId, ref: 'GiftCardOrder', default: null },
    reversalIds: { type: [Schema.Types.ObjectId], default: [], select: false },
    voidedAt: { type: Date, default: null },
    voidReason: { type: String, trim: true, maxlength: 500, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

giftCardSchema.plugin(toJSON);
giftCardSchema.plugin(paginate);

giftCardSchema.index({ status: 1, expiresAt: 1 });
giftCardSchema.index(
  { sourceOrder: 1 },
  { unique: true, partialFilterExpression: { sourceOrder: { $type: 'objectId' } }, name: 'gift_card_source_order_unique' }
);

const GiftCard = mongoose.model('GiftCard', giftCardSchema);
module.exports = GiftCard;
