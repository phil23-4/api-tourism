const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const reconciliationExceptionSchema = new Schema(
  {
    run: { type: Schema.Types.ObjectId, ref: 'ReconciliationRun', required: true, index: true },
    report: { type: Schema.Types.ObjectId, ref: 'SettlementReport', required: true, index: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true },
    type: { type: String, enum: ['payment', 'refund', 'payout'], required: true },
    code: {
      type: String,
      enum: [
        'missing_local_record',
        'amount_mismatch',
        'currency_mismatch',
        'status_mismatch',
        'missing_ledger_entry',
        'unreported_local_record',
      ],
      required: true,
      index: true,
    },
    providerTransactionId: { type: String, default: null, index: true },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment', default: null },
    refund: { type: Schema.Types.ObjectId, ref: 'Refund', default: null },
    payout: { type: Schema.Types.ObjectId, ref: 'Payout', default: null },
    amountMinor: { type: Number, default: 0, min: 0 },
    currency: { type: String, enum: ['USD', 'ZiG'], default: null },
    expectedAmountMinor: { type: Number, default: null },
    actualAmountMinor: { type: Number, default: null },
    description: { type: String, required: true, maxlength: 1000 },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    resolution: { type: String, maxlength: 1000, default: null },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

reconciliationExceptionSchema.plugin(toJSON);
reconciliationExceptionSchema.plugin(paginate);

reconciliationExceptionSchema.index({ run: 1, code: 1 });
reconciliationExceptionSchema.index({ status: 1, createdAt: -1 });

const ReconciliationException = mongoose.model('ReconciliationException', reconciliationExceptionSchema);
module.exports = ReconciliationException;
