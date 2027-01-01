const mongoose = require('mongoose');
const config = require('../config/config');
const { API_CLIENT_SCOPES, DEFAULT_API_CLIENT_SCOPES } = require('../config/apiClients');
const { toJSON } = require('./plugins');

const { Schema } = mongoose;

const apiClientSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    clientId: { type: String, required: true, unique: true, index: true },
    secretHash: { type: String, required: true, private: true },
    scopes: {
      type: [{ type: String, enum: API_CLIENT_SCOPES }],
      default: () => [...DEFAULT_API_CLIENT_SCOPES],
    },
    quotaPerMinute: {
      type: Number,
      required: true,
      min: 1,
      max: 10000,
      default: () => config.apiClients.defaultQuotaPerMinute,
    },
    quotaPerDay: { type: Number, required: true, min: 1, max: 1000000, default: () => config.apiClients.defaultQuotaPerDay },
    active: { type: Boolean, default: true, index: true },
    tokenVersion: { type: Number, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    lastUsedAt: { type: Date, default: null },
    lastTokenIssuedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

apiClientSchema.plugin(toJSON);
apiClientSchema.index({ active: 1, clientId: 1 });
apiClientSchema.index({ createdAt: -1, _id: -1 });

const ApiClient = mongoose.model('ApiClient', apiClientSchema);
module.exports = ApiClient;
