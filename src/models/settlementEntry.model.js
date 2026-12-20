const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const settlementEntrySchema = new Schema(
  {
    report: { type: Schema.Types.ObjectId, ref: 'SettlementReport', required: true, index: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true },
    providerTransactionId: { type: String, required: true, trim: true, index: true },
    type: { type: String, enum: ['payment', 'refund', 'payout'], required: true, index: true },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    status: { type: String, enum: ['settled', 'pending', 'reversed', 'failed'], required: true, index: true },
    occurredAt: { type: Date, required: true, index: true },
    feeMinor: { type: Number, default: 0, min: 0 },
    reference: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

settlementEntrySchema.plugin(toJSON);
settlementEntrySchema.plugin(paginate);

settlementEntrySchema.index({ report: 1, providerTransactionId: 1, type: 1 }, { unique: true });
settlementEntrySchema.index({ provider: 1, providerTransactionId: 1 });

const SettlementEntry = mongoose.model('SettlementEntry', settlementEntrySchema);
module.exports = SettlementEntry;
