const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const ITEM_STATUSES = ['pending', 'running', 'succeeded', 'failed', 'skipped'];

const bulkOperationItemSchema = new Schema(
  {
    bulkOperation: { type: Schema.Types.ObjectId, ref: 'BulkOperation', required: true, index: true },
    resourceType: { type: String, required: true, trim: true, maxlength: 100 },
    resourceId: { type: String, required: true, trim: true, maxlength: 200 },
    input: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ITEM_STATUSES, default: 'pending', index: true },
    attempts: { type: Number, default: 0, min: 0 },
    result: { type: Schema.Types.Mixed, default: {} },
    error: { type: String, default: null, maxlength: 500 },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

bulkOperationItemSchema.plugin(toJSON);
bulkOperationItemSchema.plugin(paginate);

bulkOperationItemSchema.index(
  { bulkOperation: 1, resourceType: 1, resourceId: 1 },
  { unique: true, name: 'bulk_operation_item_target_unique' }
);
bulkOperationItemSchema.index({ bulkOperation: 1, status: 1 });

bulkOperationItemSchema.statics.STATUSES = ITEM_STATUSES;

const BulkOperationItem = mongoose.model('BulkOperationItem', bulkOperationItemSchema);
module.exports = BulkOperationItem;
module.exports.ITEM_STATUSES = ITEM_STATUSES;
