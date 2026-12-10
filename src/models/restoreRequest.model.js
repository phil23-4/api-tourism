const mongoose = require('mongoose');

const { Schema } = mongoose;

const restoreRequestSchema = new Schema(
  {
    resourceType: {
      type: String,
      required: true,
      enum: ['user', 'profile', 'attraction', 'tour', 'destination', 'review'],
    },
    resourceId: { type: Schema.Types.ObjectId, required: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected', 'cancelled'],
      default: 'pending',
      index: true,
    },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
    decisionReason: { type: String, default: null },
    deletionBatchId: { type: String, default: null },
  },
  { timestamps: true }
);

restoreRequestSchema.index(
  { resourceType: 1, resourceId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } }
);
restoreRequestSchema.index({ status: 1, createdAt: 1 });

const RestoreRequest = mongoose.model('RestoreRequest', restoreRequestSchema);
module.exports = RestoreRequest;
