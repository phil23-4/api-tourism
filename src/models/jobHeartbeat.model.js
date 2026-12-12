const mongoose = require('mongoose');

const { Schema } = mongoose;

const jobHeartbeatSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, index: true },
    lastSuccessAt: { type: Date, default: null },
    lastErrorAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true }
);

const JobHeartbeat = mongoose.model('JobHeartbeat', jobHeartbeatSchema);
module.exports = JobHeartbeat;
