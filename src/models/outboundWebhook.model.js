const mongoose = require('mongoose');
const { OUTBOUND_WEBHOOK_EVENTS } = require('../config/outboundWebhooks');
const { toJSON } = require('./plugins');

const { Schema } = mongoose;

const outboundWebhookSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    url: { type: String, required: true, trim: true, maxlength: 2048 },
    events: { type: [{ type: String, enum: OUTBOUND_WEBHOOK_EVENTS }], default: [] },
    secretCiphertext: { type: String, required: true, private: true },
    secretPreview: { type: String, default: null },
    active: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    lastDeliveryAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastFailureAt: { type: Date, default: null },
    failureCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

outboundWebhookSchema.plugin(toJSON);

outboundWebhookSchema.index({ active: 1, events: 1 });
outboundWebhookSchema.index({ createdAt: -1, _id: -1 });

const OutboundWebhook = mongoose.model('OutboundWebhook', outboundWebhookSchema);
module.exports = OutboundWebhook;
