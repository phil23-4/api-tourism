const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const giftCardTransactionSchema = new Schema(
  {
    giftCard: { type: Schema.Types.ObjectId, ref: 'GiftCard', required: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    operationKey: { type: String, default: null },
    type: { type: String, enum: ['issue', 'redeem', 'refund', 'void', 'adjustment'], required: true, index: true },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    balanceAfterMinor: { type: Number, required: true, min: 0 },
    actor: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

giftCardTransactionSchema.plugin(toJSON);
giftCardTransactionSchema.plugin(paginate);

giftCardTransactionSchema.index({ giftCard: 1, createdAt: -1 });
giftCardTransactionSchema.index({ booking: 1, type: 1 });
giftCardTransactionSchema.index(
  { booking: 1, operationKey: 1 },
  {
    unique: true,
    partialFilterExpression: { operationKey: { $type: 'string' } },
    name: 'gift_card_transaction_operation_key_unique',
  }
);

const GiftCardTransaction = mongoose.model('GiftCardTransaction', giftCardTransactionSchema);
module.exports = GiftCardTransaction;
