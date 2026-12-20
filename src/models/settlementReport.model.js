const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const settlementReportSchema = new Schema(
  {
    reportKey: { type: String, required: true, unique: true, index: true },
    provider: { type: String, enum: ['stripe', 'paynow'], required: true, index: true },
    periodStart: { type: Date, required: true, index: true },
    periodEnd: { type: Date, required: true, index: true },
    source: { type: String, trim: true, maxlength: 254, default: 'manual' },
    rowCount: { type: Number, default: 0, min: 0 },
    checksum: { type: String, required: true },
    fileSha256: { type: String, default: null },
    status: { type: String, enum: ['imported', 'processed', 'failed'], default: 'imported', index: true },
    importedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    importedAt: { type: Date, default: Date.now },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

settlementReportSchema.plugin(toJSON);
settlementReportSchema.plugin(paginate);

const SettlementReport = mongoose.model('SettlementReport', settlementReportSchema);
module.exports = SettlementReport;
