const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON } = require('./plugins');

const mfaCredentialSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    enabled: { type: Boolean, default: false, index: true },
    secret: { type: String, default: null, select: false },
    pendingSecret: { type: String, default: null, select: false },
    pendingExpiresAt: { type: Date, default: null },
    recoveryCodeHashes: { type: [String], default: [], select: false },
    recoveryCodesGeneratedAt: { type: Date, default: null },
    lastUsedStep: { type: Number, default: null },
    confirmedAt: { type: Date, default: null },
    disabledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

mfaCredentialSchema.plugin(toJSON);

const MfaCredential = mongoose.model('MfaCredential', mfaCredentialSchema);
module.exports = MfaCredential;
