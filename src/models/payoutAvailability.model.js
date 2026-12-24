const mongoose = require('mongoose');

const { Schema } = mongoose;

// A per-currency serialization record for payout reservation and settlement
// checks. The authoritative balance is derived from the ledger and commitments;
// this document only makes concurrent reads/writes conflict and retry.
const payoutAvailabilitySchema = new Schema(
  {
    currency: { type: String, enum: ['USD', 'ZiG'], required: true, unique: true },
    revision: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

const PayoutAvailability = mongoose.model('PayoutAvailability', payoutAvailabilitySchema);
module.exports = PayoutAvailability;
