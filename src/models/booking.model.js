const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const bookingSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tour: { type: Schema.Types.ObjectId, ref: 'Tour', required: true, index: true },
    departureDate: { type: Date, required: true, index: true },
    partySize: { type: Number, required: true, min: 1 },
    unitPriceMinor: { type: Number, required: true, min: 0 },
    totalPriceMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ['USD', 'ZiG'], required: true },
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'completed', 'cancelled', 'no-show'],
      default: 'pending',
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'requires_payment', 'paid', 'failed', 'refunded', 'partially_refunded'],
      default: 'unpaid',
      index: true,
    },
    refundStatus: { type: String, enum: ['none', 'pending', 'refunded', 'failed'], default: 'none' },
    latestPayment: { type: Schema.Types.ObjectId, ref: 'Payment', default: null },
    holdExpiresAt: { type: Date, default: null, index: true },
    cancellationPolicy: {
      freeCancellationHours: { type: Number, required: true },
      refundPercentage: { type: Number, required: true },
    },
    notes: { type: String, trim: true, maxlength: 1000 },
    confirmedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    reminderSentAt: { type: Date, default: null },
    reviewRequestedAt: { type: Date, default: null },
    paidAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
    cancellationReason: { type: String, default: null },
    refundAmountMinor: { type: Number, default: 0 },
  },
  { timestamps: true }
);

bookingSchema.plugin(toJSON);
bookingSchema.plugin(paginate);

bookingSchema.index({ user: 1, createdAt: -1 });
bookingSchema.index({ tour: 1, departureDate: 1 });
bookingSchema.index({ status: 1, holdExpiresAt: 1 });
bookingSchema.index({ createdAt: 1, status: 1, currency: 1 });
bookingSchema.index({ createdAt: 1, paymentStatus: 1 });

const Booking = mongoose.model('Booking', bookingSchema);
module.exports = Booking;
