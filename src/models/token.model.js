const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON } = require('./plugins');
const { tokenTypes } = require('../config/tokens');

const tokenSchema = Schema(
  {
    token: {
      type: String,
      required: true,
      index: true,
    },
    user: {
      type: mongoose.SchemaTypes.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: [tokenTypes.REFRESH, tokenTypes.RESET_PASSWORD, tokenTypes.VERIFY_EMAIL, tokenTypes.RESTORE_ACCOUNT],
      required: true,
    },
    expires: {
      type: Date,
      required: true,
    },
    blacklisted: {
      type: Boolean,
      default: false,
    },
    // Session metadata for refresh-token-backed sessions. Access tokens carry
    // the same session id in their `sid` claim so revocation takes effect
    // immediately instead of waiting for the access token to expire.
    userAgent: { type: String, default: null },
    ipAddress: { type: String, default: null },
    lastUsedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);

// add plugin that converts mongoose to json
tokenSchema.plugin(toJSON);

// MongoDB TTL monitor removes refresh/reset/verify tokens after they expire.
tokenSchema.index({ expires: 1 }, { expireAfterSeconds: 0 });

/**
 * @typedef Token
 */
const Token = mongoose.model('Token', tokenSchema);

module.exports = Token;
