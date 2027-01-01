const mongoose = require('mongoose');
const config = require('../config/config');
const { PRIVACY_REQUEST_TYPES, PRIVACY_REQUEST_STATUSES, PRIVACY_REQUEST_DECISIONS } = require('../config/privacy');
const { toJSON } = require('./plugins');

const { Schema } = mongoose;
const DAY_MS = 24 * 60 * 60 * 1000;

const privacyRequestSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: PRIVACY_REQUEST_TYPES, required: true, index: true },
    status: { type: String, enum: PRIVACY_REQUEST_STATUSES, default: 'pending', index: true },
    reason: { type: String, trim: true, maxlength: 500, default: null },
    requestedAt: { type: Date, default: Date.now },
    dueAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + config.privacy.requestDueDays * DAY_MS),
    },
    expireAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + config.privacy.requestRetentionDays * DAY_MS),
    },
    decision: { type: String, enum: PRIVACY_REQUEST_DECISIONS, default: null },
    decisionNote: { type: String, trim: true, maxlength: 1000, default: null },
    processedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    processedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    exportFormatVersion: { type: String, default: null },
    outcome: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

privacyRequestSchema.index({ user: 1, createdAt: -1 });
privacyRequestSchema.index({ status: 1, type: 1, createdAt: 1 });
privacyRequestSchema.index(
  { user: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'pending' },
    name: 'privacy_request_pending_unique',
  }
);
privacyRequestSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
privacyRequestSchema.plugin(toJSON);

const PrivacyRequest = mongoose.model('PrivacyRequest', privacyRequestSchema);
module.exports = PrivacyRequest;
