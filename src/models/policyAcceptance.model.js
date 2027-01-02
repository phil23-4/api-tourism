const mongoose = require('mongoose');
const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');
const {
  ACCEPTABLE_LEGAL_DOCUMENT_KINDS,
  POLICY_ACCEPTANCE_CONTEXTS,
  POLICY_ACCEPTANCE_SOURCES,
  POLICY_ACCEPTANCE_SUBJECT_TYPES,
  GUEST_CONTACT_TYPES,
  LEGAL_DOCUMENT_VERSION_MAX_LENGTH,
} = require('../config/legal');

const guestContactSchema = new Schema(
  {
    type: { type: String, enum: GUEST_CONTACT_TYPES, required: true },
    value: { type: String, required: true, trim: true, maxlength: 254 },
  },
  { _id: false }
);

const evidenceSchema = new Schema(
  {
    requestId: { type: String, trim: true, maxlength: 200, default: null },
    ipHash: { type: String, maxlength: 64, default: null },
    userAgentHash: { type: String, maxlength: 64, default: null },
  },
  { _id: false }
);

const policyAcceptanceSchema = new Schema(
  {
    kind: { type: String, enum: ACCEPTABLE_LEGAL_DOCUMENT_KINDS, required: true, index: true },
    version: { type: String, required: true, trim: true, maxlength: LEGAL_DOCUMENT_VERSION_MAX_LENGTH },
    checksum: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    context: { type: String, enum: POLICY_ACCEPTANCE_CONTEXTS, required: true },
    subjectType: { type: String, enum: POLICY_ACCEPTANCE_SUBJECT_TYPES, required: true },
    subjectKey: { type: String, required: true, maxlength: 200 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    operatorId: { type: Schema.Types.ObjectId, ref: 'Operator', default: null },
    guestContact: { type: guestContactSchema, default: null },
    acceptedAt: { type: Date, required: true, default: Date.now },
    source: { type: String, enum: POLICY_ACCEPTANCE_SOURCES, required: true },
    evidence: { type: evidenceSchema, default: () => ({}) },
  },
  { timestamps: true }
);

policyAcceptanceSchema.plugin(toJSON);
policyAcceptanceSchema.plugin(paginate);

policyAcceptanceSchema.index({ subjectKey: 1, kind: 1, version: 1 }, { unique: true });
policyAcceptanceSchema.index({ userId: 1, kind: 1, version: -1 });
policyAcceptanceSchema.index({ operatorId: 1, kind: 1, version: -1 });
policyAcceptanceSchema.index({ kind: 1, version: 1, context: 1 });

// Acceptance evidence is append-only. There is no update route, and the model
// refuses saves against an existing record as a second line of defence.
policyAcceptanceSchema.pre('save', function () {
  if (this.isNew) return;
  const error = new Error('Policy acceptances are immutable');
  error.code = 'POLICY_ACCEPTANCE_IMMUTABLE';
  throw error;
});

const PolicyAcceptance = mongoose.model('PolicyAcceptance', policyAcceptanceSchema);
module.exports = PolicyAcceptance;
