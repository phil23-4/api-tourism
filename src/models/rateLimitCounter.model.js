const mongoose = require('mongoose');

const { Schema } = mongoose;

const rateLimitCounterSchema = new Schema({
  key: { type: String, required: true, unique: true, index: true },
  hits: { type: Number, required: true, default: 0, min: 0 },
  resetAt: { type: Date, required: true },
});

rateLimitCounterSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

const RateLimitCounter = mongoose.model('RateLimitCounter', rateLimitCounterSchema);
module.exports = RateLimitCounter;
