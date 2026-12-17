const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const payoutAccountSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: String, enum: ['stripe_connect'], default: 'stripe_connect', index: true },
    providerAccountId: { type: String, required: true, unique: true, index: true },
    email: { type: String, trim: true, lowercase: true, default: null },
    country: { type: String, trim: true, uppercase: true, default: 'ZW' },
    status: {
      type: String,
      enum: ['pending', 'onboarding', 'active', 'restricted', 'disabled'],
      default: 'pending',
      index: true,
    },
    onboardingComplete: { type: Boolean, default: false },
    chargesEnabled: { type: Boolean, default: false },
    payoutsEnabled: { type: Boolean, default: false },
    detailsSubmitted: { type: Boolean, default: false },
    requirementsDue: { type: [String], default: [] },
    requirementsPastDue: { type: [String], default: [] },
    disabledReason: { type: String, default: null },
    lastSyncedAt: { type: Date, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

payoutAccountSchema.plugin(toJSON);
payoutAccountSchema.plugin(paginate);

payoutAccountSchema.index({ user: 1, provider: 1 }, { unique: true });

const PayoutAccount = mongoose.model('PayoutAccount', payoutAccountSchema);
module.exports = PayoutAccount;
