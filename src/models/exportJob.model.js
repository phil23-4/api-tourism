const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const EXPORT_STATUSES = ['queued', 'processing', 'completed', 'failed', 'expired'];
const EXPORT_FORMATS = ['csv', 'jsonl'];

const exportJobSchema = new Schema(
  {
    kind: { type: String, required: true, trim: true, maxlength: 100, index: true },
    format: { type: String, enum: EXPORT_FORMATS, default: 'csv' },
    filters: { type: Schema.Types.Mixed, default: {} },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: { type: String, enum: EXPORT_STATUSES, default: 'queued', index: true },
    rowCount: { type: Number, default: 0, min: 0 },
    fileName: { type: String, default: null },
    contentType: { type: String, default: null },
    fileId: { type: Schema.Types.ObjectId, default: null },
    fileSize: { type: Number, default: 0, min: 0 },
    checksum: { type: String, default: null },
    error: { type: String, maxlength: 500, default: null },
    requestId: { type: String, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
    expiredAt: { type: Date, default: null },
    leaseOwner: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    idempotencyKey: { type: String, default: null, private: true },
  },
  { timestamps: true }
);

exportJobSchema.plugin(toJSON);
exportJobSchema.plugin(paginate);

exportJobSchema.index({ status: 1, createdAt: 1 });
exportJobSchema.index({ requestedBy: 1, createdAt: -1 });
exportJobSchema.index({ expiresAt: 1, status: 1 });
exportJobSchema.index({ status: 1, leaseExpiresAt: 1, createdAt: 1 });
exportJobSchema.index(
  { requestedBy: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' }, requestedBy: { $type: 'objectId' } },
    name: 'export_job_actor_idempotency_key_unique',
  }
);

exportJobSchema.statics.STATUSES = EXPORT_STATUSES;
exportJobSchema.statics.FORMATS = EXPORT_FORMATS;

const ExportJob = mongoose.model('ExportJob', exportJobSchema);
module.exports = ExportJob;
module.exports.EXPORT_STATUSES = EXPORT_STATUSES;
module.exports.EXPORT_FORMATS = EXPORT_FORMATS;
