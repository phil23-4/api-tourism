const mongoose = require('mongoose');
const { OUTBOUND_WEBHOOK_EVENTS } = require('../config/outboundWebhooks');
const { toJSON, paginate } = require('./plugins');

const { Schema } = mongoose;

const deliveryAttemptSchema = new Schema(
  {
    attempt: { type: Number, required: true },
    at: { type: Date, required: true },
    statusCode: { type: Number, default: null },
    durationMs: { type: Number, default: 0 },
    error: { type: String, default: null },
  },
  { _id: false }
);

const outboundWebhookDeliverySchema = new Schema(
  {
    webhook: { type: Schema.Types.ObjectId, ref: 'OutboundWebhook', required: true, index: true },
    eventId: { type: String, required: true },
    eventType: { type: String, enum: OUTBOUND_WEBHOOK_EVENTS, required: true, index: true },
    payload: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'retrying', 'delivered', 'dead_letter'],
      default: 'pending',
      index: true,
    },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 8, min: 1 },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    lockedUntil: { type: Date, default: null },
    lastAttemptAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    lastStatusCode: { type: Number, default: null },
    lastError: { type: String, default: null },
    attemptsLog: { type: [deliveryAttemptSchema], default: [] },
    expireAt: { type: Date, default: null },
  },
  { timestamps: true }
);

outboundWebhookDeliverySchema.plugin(toJSON);
outboundWebhookDeliverySchema.plugin(paginate);

outboundWebhookDeliverySchema.index(
  { webhook: 1, eventId: 1 },
  { unique: true, name: 'outbound_webhook_delivery_event_unique' }
);
outboundWebhookDeliverySchema.index({ status: 1, nextAttemptAt: 1, lockedUntil: 1 });
outboundWebhookDeliverySchema.index({ expireAt: 1 }, { expireAfterSeconds: 0, name: 'outbound_webhook_delivery_ttl' });

const OutboundWebhookDelivery = mongoose.model('OutboundWebhookDelivery', outboundWebhookDeliverySchema);
module.exports = OutboundWebhookDelivery;
