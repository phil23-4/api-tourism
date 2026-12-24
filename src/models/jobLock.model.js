const mongoose = require('mongoose');

const { Schema } = mongoose;

const jobLockSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    owner: { type: String, required: true },
    fencingToken: { type: Number, default: 0, min: 0 },
    heartbeatAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

jobLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const JobLock = mongoose.model('JobLock', jobLockSchema);
module.exports = JobLock;
