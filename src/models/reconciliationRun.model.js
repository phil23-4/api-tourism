const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const reconciliationRunSchema = new Schema(
  {
    report: { type: Schema.Types.ObjectId, ref: 'SettlementReport', required: true, index: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    status: { type: String, enum: ['running', 'completed', 'failed'], default: 'running', index: true },
    rowCount: { type: Number, default: 0, min: 0 },
    matchedCount: { type: Number, default: 0, min: 0 },
    exceptionCount: { type: Number, default: 0, min: 0 },
    totals: {
      type: [
        {
          currency: { type: String, enum: ['USD', 'ZiG'] },
          providerMinor: { type: Number, default: 0 },
          localMinor: { type: Number, default: 0 },
          differenceMinor: { type: Number, default: 0 },
        },
      ],
      default: [],
    },
    startedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    completedAt: { type: Date, default: null },
    error: { type: String, default: null, maxlength: 500 },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

reconciliationRunSchema.plugin(toJSON);
reconciliationRunSchema.plugin(paginate);

reconciliationRunSchema.index({ createdAt: -1 });

const ReconciliationRun = mongoose.model('ReconciliationRun', reconciliationRunSchema);
module.exports = ReconciliationRun;
