const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const notificationSchema = new Schema(
  {
    type: {
      type: String,
      enum: [
        'booking.created',
        'booking.confirmed',
        'booking.cancelled',
        'booking.refunded',
        'booking.reminder',
        'booking.review_request',
        'support.ticket_received',
        'support.reply',
        'gift_card.purchased',
        'auth.verify_email',
        'auth.password_reset',
        'auth.account_exists',
        'auth.account_restore',
        'auth.email_change_verification',
        'auth.email_change_notice',
        'announcement',
        'system.generic',
      ],
      required: true,
      index: true,
    },
    channel: { type: String, enum: ['email', 'sms', 'whatsapp'], default: 'email', index: true },
    recipient: { type: String, required: true, trim: true, lowercase: true },
    template: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    locale: { type: String, default: 'en', trim: true, maxlength: 20 },
    respectPreferences: { type: Boolean, default: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'sent', 'failed', 'skipped'],
      default: 'pending',
      index: true,
    },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 5, min: 1 },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    lockedAt: { type: Date, default: null },
    lockId: { type: String, default: null },
    sentAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    retryCount: { type: Number, default: 0, min: 0 },
    lastRetryAt: { type: Date, default: null },
    dedupeKey: { type: String, required: true, unique: true, index: true },
    booking: { type: Schema.Types.ObjectId, ref: 'Booking', default: null, index: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  },
  { timestamps: true }
);

notificationSchema.plugin(toJSON);
notificationSchema.plugin(paginate);

notificationSchema.index({ status: 1, nextAttemptAt: 1 });
notificationSchema.index({ type: 1, createdAt: -1 });
notificationSchema.index({ createdAt: -1 });
notificationSchema.index({ status: 1, createdAt: -1 });
notificationSchema.index({ channel: 1, createdAt: -1 });
notificationSchema.index({ recipient: 1, createdAt: -1 });
notificationSchema.index({ booking: 1, createdAt: -1 });

const Notification = mongoose.model('Notification', notificationSchema);
module.exports = Notification;
