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
      enum: ['unpaid', 'requires_payment', 'deposit_paid', 'paid', 'failed', 'refunded', 'partially_refunded'],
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
    // Set in the same conditional transition that returns the party's places
    // to TourDeparture. The marker makes capacity release exactly once.
    capacityReleasedAt: { type: Date, default: null },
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
    // Sum of pending and succeeded refunds. Enforces one cancellation-policy
    // cap across every payment attached to this booking.
    refundAllocatedMinor: { type: Number, default: 0, min: 0 },
    disputeHoldMinor: { type: Number, default: 0, min: 0 },
    subtotalMinor: { type: Number, default: null, min: 0 },
    promoDiscountMinor: { type: Number, default: 0, min: 0 },
    giftCardCreditMinor: { type: Number, default: 0, min: 0 },
    giftCardRefundDueMinor: { type: Number, default: 0, min: 0 },
    giftCardRefundedMinor: { type: Number, default: 0, min: 0 },
    // Stored explicitly on new bookings. Older bookings leave these unset and
    // are treated as having no promo/gift-card adjustment.
    amountDueMinor: { type: Number, default: null, min: 0 },
    paidAmountMinor: { type: Number, default: null, min: 0 },
    fullyPaidAt: { type: Date, default: null },
    promoCode: { type: Schema.Types.ObjectId, ref: 'PromoCode', default: null },
    promoRedemption: { type: Schema.Types.ObjectId, ref: 'PromoRedemption', default: null },
    depositSchedule: { type: Schema.Types.ObjectId, ref: 'DepositSchedule', default: null },
    idempotencyKey: { type: String, default: null, private: true },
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
bookingSchema.index(
  { user: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'booking_user_idempotency_key_unique',
  }
);

const Booking = mongoose.model('Booking', bookingSchema);
module.exports = Booking;
