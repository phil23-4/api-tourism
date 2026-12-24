const mongoose = require('mongoose');

const { Schema } = mongoose;

// Durable per-account/per-IP abuse state shared across API processes. `failures`
// is a consecutive attempt/failure counter and `blockedUntil` drives the
// exponential delay. The TTL removes inactive accounts' state after one day.
const authThrottleSchema = new Schema(
  {
    scope: { type: String, required: true, index: true },
    key: { type: String, required: true },
    failures: { type: Number, required: true, default: 0, min: 0 },
    lastFailureAt: { type: Date, default: null },
    blockedUntil: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

authThrottleSchema.index({ scope: 1, key: 1 }, { unique: true });
authThrottleSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const AuthThrottle = mongoose.model('AuthThrottle', authThrottleSchema);
module.exports = AuthThrottle;
