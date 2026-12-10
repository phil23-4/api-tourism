const mongoose = require('mongoose');

const { Schema } = mongoose;

const deletionBatchSchema = new Schema(
  {
    batchId: { type: String, required: true, unique: true, index: true },
    rootResourceType: {
      type: String,
      required: true,
      enum: ['user', 'profile', 'attraction', 'tour', 'destination', 'review'],
    },
    rootResourceId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: ['in_progress', 'completed', 'failed'], default: 'in_progress', index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorRole: { type: String, default: null },
    reason: { type: String, default: null },
    requestId: { type: String, default: null },
    error: { type: String, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

deletionBatchSchema.index({ status: 1, createdAt: 1 });

const DeletionBatch = mongoose.model('DeletionBatch', deletionBatchSchema);
module.exports = DeletionBatch;
