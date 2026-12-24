const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON } = require('./plugins');

const paymentDisputeSchema = new Schema(
  {
    provider: { type: String, enum: ['stripe'], required: true, index: true },
    providerDisputeId: { type: String, required: true, index: true },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment', required: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['open', 'won', 'lost', 'closed'], default: 'open', index: true },
    providerStatus: { type: String, default: null },
    reason: { type: String, default: null },
    fundsWithdrawnAt: { type: Date, default: null },
    fundsReinstatedAt: { type: Date, default: null },
    resolvedAt: { type: Date, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

paymentDisputeSchema.plugin(toJSON);
paymentDisputeSchema.index({ provider: 1, providerDisputeId: 1 }, { unique: true });
paymentDisputeSchema.index({ booking: 1, status: 1 });

const PaymentDispute = mongoose.model('PaymentDispute', paymentDisputeSchema);
module.exports = PaymentDispute;
