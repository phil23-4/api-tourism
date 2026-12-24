const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const BULK_OPERATION_STATUSES = [
  'awaiting_approval',
  'queued',
  'running',
  'completed',
  'partially_failed',
  'failed',
  'cancelled',
  'rejected',
  'expired',
];

const bulkOperationSchema = new Schema(
  {
    action: { type: String, required: true, index: true, trim: true, maxlength: 100 },
    resourceType: { type: String, required: true, trim: true, maxlength: 100 },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    selection: { type: Schema.Types.Mixed, default: {} },
    options: { type: Schema.Types.Mixed, default: {} },
    reason: { type: String, trim: true, maxlength: 1000, default: null },
    status: { type: String, enum: BULK_OPERATION_STATUSES, default: 'queued', index: true },
    requiresApproval: { type: Boolean, default: false },
    approval: { type: Schema.Types.ObjectId, ref: 'ApprovalRequest', default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    totalItems: { type: Number, default: 0, min: 0 },
    processedItems: { type: Number, default: 0, min: 0 },
    succeededItems: { type: Number, default: 0, min: 0 },
    failedItems: { type: Number, default: 0, min: 0 },
    skippedItems: { type: Number, default: 0, min: 0 },
    cancelRequestedAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    leaseOwner: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
    lastError: { type: String, default: null, maxlength: 500 },
    requestId: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

bulkOperationSchema.plugin(toJSON);
bulkOperationSchema.plugin(paginate);

bulkOperationSchema.index({ status: 1, createdAt: 1 });
bulkOperationSchema.index({ requestedBy: 1, createdAt: -1 });
bulkOperationSchema.index({ action: 1, status: 1 });

bulkOperationSchema.statics.STATUSES = BULK_OPERATION_STATUSES;

const BulkOperation = mongoose.model('BulkOperation', bulkOperationSchema);
module.exports = BulkOperation;
module.exports.BULK_OPERATION_STATUSES = BULK_OPERATION_STATUSES;
