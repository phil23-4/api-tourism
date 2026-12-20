const mongoose = require('mongoose');

const { Schema } = mongoose;

const mfaChallengeSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: 5, min: 1, max: 10 },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    consumedReason: { type: String, default: null },
    ipAddress: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  { timestamps: true }
);

mfaChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
mfaChallengeSchema.index({ user: 1, consumedAt: 1, expiresAt: 1 });

const MfaChallenge = mongoose.model('MfaChallenge', mfaChallengeSchema);
module.exports = MfaChallenge;
