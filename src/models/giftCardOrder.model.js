const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const GIFT_CARD_ORDER_STATUSES = ['pending_payment', 'paid', 'fulfilled', 'failed', 'cancelled', 'expired', 'reversed'];

const giftCardOrderSchema = new Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true, index: true },
    method: { type: String, required: true },
    purchaserName: { type: String, required: true, trim: true, maxlength: 200 },
    purchaserEmail: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, index: true },
    recipientName: { type: String, trim: true, maxlength: 200, default: null },
    recipientEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: null, index: true },
    status: { type: String, enum: GIFT_CARD_ORDER_STATUSES, default: 'pending_payment', index: true },
    providerPaymentId: { type: String, default: null, index: true },
    providerChargeId: { type: String, default: null },
    providerReference: { type: String, default: null, index: true },
    providerStatus: { type: String, default: null },
    checkoutRedirectUrl: { type: String, default: null },
    checkoutPollUrl: { type: String, default: null },
    checkoutInstructions: { type: String, default: null },
    authorizationCode: { type: String, default: null },
    authorizationExpires: { type: String, default: null },
    failureCode: { type: String, default: null },
    failureMessage: { type: String, default: null, maxlength: 500 },
    paidAt: { type: Date, default: null },
    fulfilledAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    reversedMinor: { type: Number, default: 0, min: 0 },
    shortfallMinor: { type: Number, default: 0, min: 0 },
    reversedAt: { type: Date, default: null },
    giftCard: { type: Schema.Types.ObjectId, ref: 'GiftCard', default: null, index: true },
    receiptTokenHash: { type: String, required: true, unique: true, index: true },
    receiptTokenExpiresAt: { type: Date, required: true },
    idempotencyKey: { type: String, default: null },
    requestHash: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

giftCardOrderSchema.plugin(toJSON);
giftCardOrderSchema.plugin(paginate);

giftCardOrderSchema.index({ status: 1, createdAt: 1 });
giftCardOrderSchema.index(
  { purchaserEmail: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'gift_card_order_idempotency_unique',
  }
);

const GiftCardOrder = mongoose.model('GiftCardOrder', giftCardOrderSchema);
module.exports = GiftCardOrder;
module.exports.GIFT_CARD_ORDER_STATUSES = GIFT_CARD_ORDER_STATUSES;
