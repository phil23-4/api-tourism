/* eslint-disable no-param-reassign */
const mongoose = require('mongoose');

const { Schema } = mongoose;
const { paginate } = require('./plugins');

const ledgerEntrySchema = new Schema(
  {
    // Idempotency key for the movement, for example `charge:<paymentId>`.
    dedupeKey: { type: String, required: true, unique: true, index: true },
    type: {
      type: String,
      enum: [
        'charge',
        'refund',
        'payout',
        'adjustment',
        'provider_fee',
        'promo_discount',
        'gift_card_issue',
        'gift_card_purchase',
        'gift_card_reversal',
        'gift_card_redeem',
        'gift_card_refund',
        'gift_card_void',
      ],
      required: true,
      index: true,
    },
    direction: { type: String, enum: ['in', 'out'], required: true },
    account: {
      type: String,
      enum: [
        'platform_cash',
        'operator_payable',
        'customer_refund',
        'operator_payout',
        'gift_card_liability',
        'promo_discount',
      ],
      default: 'platform_cash',
    },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true, index: true },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment', default: null, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    refund: { type: Schema.Types.ObjectId, ref: 'Refund', default: null, index: true },
    payout: { type: Schema.Types.ObjectId, ref: 'Payout', default: null, index: true },
    description: { type: String, trim: true, maxlength: 500, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

ledgerEntrySchema.plugin(paginate);

ledgerEntrySchema.index({ createdAt: -1 });
ledgerEntrySchema.index({ type: 1, createdAt: -1 });
ledgerEntrySchema.index({ currency: 1, createdAt: -1 });
ledgerEntrySchema.index({ type: 1, currency: 1, createdAt: 1 });

// Ledger entries intentionally keep their timestamps: operators need to see
// when money moved. Other models hide them through the shared toJSON plugin.
ledgerEntrySchema.set('toJSON', {
  transform(doc, ret) {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

const LedgerEntry = mongoose.model('LedgerEntry', ledgerEntrySchema);
module.exports = LedgerEntry;
