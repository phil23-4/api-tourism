const mongoose = require('mongoose');

const { Schema } = mongoose;

const apiClientUsageSchema = new Schema(
  {
    client: { type: Schema.Types.ObjectId, ref: 'ApiClient', required: true, index: true },
    day: { type: String, required: true },
    requests: { type: Number, default: 0, min: 0 },
    clientErrors: { type: Number, default: 0, min: 0 },
    serverErrors: { type: Number, default: 0, min: 0 },
    totalDurationMs: { type: Number, default: 0, min: 0 },
    expireAt: { type: Date, default: null },
  },
  { timestamps: true }
);

apiClientUsageSchema.index({ client: 1, day: 1 }, { unique: true, name: 'api_client_usage_client_day_unique' });
apiClientUsageSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0, name: 'api_client_usage_ttl' });

const ApiClientUsage = mongoose.model('ApiClientUsage', apiClientUsageSchema);
module.exports = ApiClientUsage;
