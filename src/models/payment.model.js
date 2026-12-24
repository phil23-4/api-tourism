const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const TERMINAL_STATUSES = ['succeeded', 'failed', 'cancelled', 'refunded'];

const paymentSchema = new Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true, index: true },
    method: {
      type: String,
      enum: ['card', 'ecocash', 'onemoney', 'innbucks', 'paynow', 'other'],
      default: 'card',
    },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    amountMinor: { type: Number, required: true, min: 1 },
    receivedAmountMinor: { type: Number, default: 0, min: 0 },
    refundedAmountMinor: { type: Number, default: 0, min: 0 },
    reservedRefundMinor: { type: Number, default: 0, min: 0 },
    capturedAmountMinor: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: [
        'requires_payment',
        'requires_action',
        'processing',
        'requires_capture',
        'succeeded',
        'requires_reconciliation',
        'failed',
        'cancelled',
        'partially_refunded',
        'refunded',
      ],
      default: 'requires_payment',
      index: true,
    },
    purpose: { type: String, enum: ['full', 'deposit', 'balance'], default: 'full', index: true },
    schedule: { type: Schema.Types.ObjectId, ref: 'DepositSchedule', default: null, index: true },
    // A booking may only have one in-flight payment at a time. `active` is
    // cleared as soon as the payment reaches a terminal state.
    active: { type: Boolean, default: true, index: true },
    captureMethod: { type: String, enum: ['automatic', 'manual'], default: 'automatic' },
    providerPaymentId: { type: String, default: null, index: true },
    providerChargeId: { type: String, default: null },
    providerReference: { type: String, default: null, index: true },
    providerStatus: { type: String, default: null },
    pollUrl: { type: String, default: null },
    redirectUrl: { type: String, default: null },
    instructions: { type: String, default: null },
    authorizationCode: { type: String, default: null },
    authorizationExpires: { type: String, default: null },
    failureCode: { type: String, default: null },
    failureMessage: { type: String, default: null },
    idempotencyKey: { type: String, default: null, private: true },
    idempotencyActor: { type: Schema.Types.ObjectId, ref: 'User', default: null, private: true },
    providerIdempotencyKey: { type: String, default: null, private: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    lastSyncedAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

paymentSchema.plugin(toJSON);
paymentSchema.plugin(paginate);

paymentSchema.index({ booking: 1, status: 1 });
paymentSchema.index({ user: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: 1 });
paymentSchema.index({ status: 1, paidAt: 1, currency: 1 });
paymentSchema.index({ paidAt: 1, currency: 1 });
paymentSchema.index({ provider: 1, providerPaymentId: 1 });
paymentSchema.index(
  { idempotencyActor: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: 'string' },
      idempotencyActor: { $type: 'objectId' },
    },
    name: 'payment_actor_idempotency_key_unique',
  }
);
paymentSchema.index(
  { booking: 1 },
  { unique: true, partialFilterExpression: { active: true }, name: 'booking_active_unique' }
);

paymentSchema.statics.TERMINAL_STATUSES = TERMINAL_STATUSES;

const Payment = mongoose.model('Payment', paymentSchema);
module.exports = Payment;
