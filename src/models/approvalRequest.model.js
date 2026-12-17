const mongoose = require('mongoose');

const { Schema } = mongoose;
const { toJSON, paginate } = require('./plugins');

const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'cancelled', 'expired'];

const approvalSchema = new Schema(
  {
    action: { type: String, required: true, index: true, trim: true, maxlength: 100 },
    resourceType: { type: String, required: true, trim: true, maxlength: 100 },
    resourceIds: { type: [String], default: [] },
    operation: { type: Schema.Types.ObjectId, ref: 'BulkOperation', default: null },
    payload: { type: Schema.Types.Mixed, default: {} },
    payloadHash: { type: String, required: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reason: { type: String, trim: true, maxlength: 1000, default: null },
    requiredApprovals: { type: Number, default: 1, min: 1, max: 10 },
    approvals: {
      type: [
        new Schema(
          {
            user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
            at: { type: Date, default: Date.now },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    status: { type: String, enum: APPROVAL_STATUSES, default: 'pending', index: true },
    expiresAt: { type: Date, required: true, index: true },
    decidedAt: { type: Date, default: null },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decisionReason: { type: String, trim: true, maxlength: 1000, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

approvalSchema.plugin(toJSON);
approvalSchema.plugin(paginate);

approvalSchema.index({ status: 1, expiresAt: 1 });
approvalSchema.index({ requestedBy: 1, status: 1 });
approvalSchema.index(
  { operation: 1 },
  { unique: true, partialFilterExpression: { operation: { $type: 'objectId' } }, name: 'approval_operation_unique' }
);

approvalSchema.statics.STATUSES = APPROVAL_STATUSES;

const ApprovalRequest = mongoose.model('ApprovalRequest', approvalSchema);
module.exports = ApprovalRequest;
module.exports.APPROVAL_STATUSES = APPROVAL_STATUSES;
