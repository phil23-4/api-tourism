const mongoose = require('mongoose');

const { Schema } = mongoose;

const jobHeartbeatSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, index: true },
    lastSuccessAt: { type: Date, default: null },
    lastErrorAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    lastRunAt: { type: Date, default: null },
    lastRunStatus: { type: String, default: null },
    itemsChecked: { type: Number, default: 0, min: 0 },
    itemsClaimed: { type: Number, default: 0, min: 0 },
    itemsSucceeded: { type: Number, default: 0, min: 0 },
    itemsFailed: { type: Number, default: 0, min: 0 },
    itemsRetrying: { type: Number, default: 0, min: 0 },
    itemsDeadLettered: { type: Number, default: 0, min: 0 },
    staleWorkCount: { type: Number, default: 0, min: 0 },
    lastRunSummary: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

const JobHeartbeat = mongoose.model('JobHeartbeat', jobHeartbeatSchema);
module.exports = JobHeartbeat;
