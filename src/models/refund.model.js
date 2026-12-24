const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const refundSchema = new Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment', required: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: String, enum: ['stripe', 'paynow', 'manual'], required: true, index: true },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ['pending', 'requires_reconciliation', 'succeeded', 'failed'],
      default: 'pending',
      index: true,
    },
    trigger: {
      type: String,
      enum: ['operator', 'cancellation', 'late_payment', 'chargeback'],
      default: 'operator',
    },
    reason: { type: String, trim: true, maxlength: 500, default: null },
    overridePolicy: { type: Boolean, default: false },
    manual: { type: Boolean, default: false },
    evidenceReference: { type: String, trim: true, maxlength: 500, default: null },
    providerIdempotencyKey: { type: String, default: null },
    idempotencyKey: { type: String, default: null, private: true },
    providerRefundId: { type: String, default: null, index: true },
    providerStatus: { type: String, default: null },
    failureCode: { type: String, default: null },
    failureMessage: { type: String, default: null },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    processedAt: { type: Date, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

refundSchema.plugin(toJSON);
refundSchema.plugin(paginate);

refundSchema.index({ payment: 1, createdAt: -1 });
refundSchema.index({ status: 1, createdAt: 1 });
refundSchema.index({ status: 1, processedAt: 1, currency: 1 });
refundSchema.index(
  { requestedBy: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: 'string' },
      requestedBy: { $type: 'objectId' },
    },
    name: 'refund_actor_idempotency_key_unique',
  }
);
refundSchema.index(
  { provider: 1, providerRefundId: 1 },
  { unique: true, partialFilterExpression: { providerRefundId: { $type: 'string' } } }
);

const Refund = mongoose.model('Refund', refundSchema);
module.exports = Refund;
