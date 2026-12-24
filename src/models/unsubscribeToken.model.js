const mongoose = require('mongoose');

const { Schema } = mongoose;

const unsubscribeTokenSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    scope: { type: String, required: true, index: true },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

unsubscribeTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const UnsubscribeToken = mongoose.model('UnsubscribeToken', unsubscribeTokenSchema);
module.exports = UnsubscribeToken;
