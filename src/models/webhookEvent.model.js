const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON } = require('./plugins');

const WEBHOOK_EVENT_STATUSES = ['processing', 'processed', 'failed', 'ignored'];

const webhookEventSchema = new Schema(
  {
    provider: { type: String, enum: ['stripe', 'paynow'], required: true },
    eventId: { type: String, required: true },
    type: { type: String, default: 'unknown' },
    status: { type: String, enum: WEBHOOK_EVENT_STATUSES, default: 'processing', index: true },
    processingOwner: { type: String, default: null },
    processingExpiresAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    payloadHash: { type: String, default: null },
    payload: { type: String, default: null, select: false, maxlength: 2000000 },
    replayCount: { type: Number, default: 0, min: 0 },
    lastReplayedAt: { type: Date, default: null },
    lastReplayedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment', default: null },
    giftCardOrder: { type: Schema.Types.ObjectId, ref: 'GiftCardOrder', default: null },
    error: { type: String, default: null },
    processedAt: { type: Date, default: null },
    expireAt: { type: Date, default: null },
  },
  { timestamps: true }
);

webhookEventSchema.plugin(toJSON);

webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
webhookEventSchema.index({ status: 1, createdAt: 1 });
webhookEventSchema.index({ status: 1, processingExpiresAt: 1 });
webhookEventSchema.index({ createdAt: -1 });
webhookEventSchema.index({ provider: 1, status: 1, createdAt: -1 });
webhookEventSchema.index({ type: 1, createdAt: -1 });
webhookEventSchema.index({ payment: 1, createdAt: -1 });
webhookEventSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);
module.exports = WebhookEvent;
module.exports.WEBHOOK_EVENT_STATUSES = WEBHOOK_EVENT_STATUSES;
