const mongoose = require('mongoose');
const { Schema } = mongoose;
const { toJSON } = require('./plugins');
const { CONSENT_PURPOSES, CONSENT_STATUSES, CONSENT_SOURCES } = require('../config/privacy');

const consentHistorySchema = new Schema(
  {
    status: { type: String, enum: CONSENT_STATUSES, required: true },
    policyVersion: { type: String, required: true },
    source: { type: String, enum: CONSENT_SOURCES, required: true },
    at: { type: Date, required: true, default: Date.now },
  },
  { _id: false }
);

const consentRecordSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    purpose: { type: String, enum: CONSENT_PURPOSES, required: true, index: true },
    status: { type: String, enum: CONSENT_STATUSES, required: true },
    policyVersion: { type: String, required: true },
    source: { type: String, enum: CONSENT_SOURCES, required: true },
    grantedAt: { type: Date, default: null },
    withdrawnAt: { type: Date, default: null },
    history: { type: [consentHistorySchema], default: [] },
  },
  { timestamps: true }
);

consentRecordSchema.index({ user: 1, purpose: 1 }, { unique: true });
consentRecordSchema.index({ purpose: 1, status: 1 });
consentRecordSchema.plugin(toJSON);

const ConsentRecord = mongoose.model('ConsentRecord', consentRecordSchema);
module.exports = ConsentRecord;
