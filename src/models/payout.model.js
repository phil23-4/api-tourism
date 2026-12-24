const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const payoutSchema = new Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    recipient: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    provider: { type: String, enum: ['stripe_connect', 'paynow', 'manual'], required: true, index: true },
    providerAccountId: { type: String, default: null },
    providerTransferId: { type: String, default: null, index: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'paid', 'partially_reversed', 'failed'],
      default: 'pending',
      index: true,
    },
    reversedAmountMinor: { type: Number, default: 0, min: 0 },
    referenceNote: { type: String, trim: true, maxlength: 200, default: null },
    notes: { type: String, trim: true, maxlength: 1000, default: null },
    failureReason: { type: String, default: null },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    idempotencyKey: { type: String, default: null, private: true },
    processedAt: { type: Date, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

payoutSchema.plugin(toJSON);
payoutSchema.plugin(paginate);

payoutSchema.index({ recipient: 1, createdAt: -1 });
payoutSchema.index({ status: 1, createdAt: 1 });
payoutSchema.index({ status: 1, processedAt: 1, currency: 1 });
payoutSchema.index(
  { requestedBy: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' }, requestedBy: { $type: 'objectId' } },
    name: 'payout_actor_idempotency_key_unique',
  }
);
payoutSchema.index(
  { provider: 1, providerTransferId: 1 },
  { unique: true, partialFilterExpression: { providerTransferId: { $type: 'string' } } }
);

const Payout = mongoose.model('Payout', payoutSchema);
module.exports = Payout;
