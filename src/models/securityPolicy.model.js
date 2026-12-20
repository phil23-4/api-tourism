const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON } = require('./plugins');

const mfaPolicySchema = new Schema(
  {
    requiredRoles: { type: [String], default: [] },
    challengeExpiryMinutes: { type: Number, default: 5, min: 1, max: 30 },
    maxAttempts: { type: Number, default: 5, min: 1, max: 10 },
  },
  { _id: false }
);

const adminIpPolicySchema = new Schema(
  {
    enabled: { type: Boolean, default: false },
    cidrs: { type: [String], default: [] },
    roles: { type: [String], default: ['admin'] },
  },
  { _id: false }
);

const sessionPolicySchema = new Schema(
  {
    accessTokenMinutes: { type: Number, default: 30, min: 5, max: 720 },
    refreshTokenDays: { type: Number, default: 30, min: 1, max: 365 },
    idleTimeoutMinutes: { type: Number, default: 0, min: 0, max: 10080 },
    maxActiveSessions: { type: Number, default: 0, min: 0, max: 100 },
  },
  { _id: false }
);

const auditPolicySchema = new Schema(
  {
    retentionDays: { type: Number, default: 365, min: 1, max: 3650 },
  },
  { _id: false }
);

const securityPolicySchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    mfa: { type: mfaPolicySchema, default: () => ({}) },
    adminIpAllowlist: { type: adminIpPolicySchema, default: () => ({}) },
    session: { type: sessionPolicySchema, default: () => ({}) },
    audit: { type: auditPolicySchema, default: () => ({}) },
    version: { type: Number, default: 0, min: 0 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

securityPolicySchema.plugin(toJSON);

const SecurityPolicy = mongoose.model('SecurityPolicy', securityPolicySchema);
module.exports = SecurityPolicy;
