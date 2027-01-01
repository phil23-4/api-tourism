const mongoose = require('mongoose');
const { auditActions, auditResourceTypes } = require('../config/audit');
const { paginate } = require('./plugins');

const { Schema } = mongoose;

const auditEventSchema = new Schema(
  {
    action: {
      type: String,
      required: true,
      enum: auditActions,
    },
    resourceType: {
      type: String,
      required: true,
      enum: auditResourceTypes,
    },
    resourceId: { type: Schema.Types.ObjectId, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorRole: { type: String, default: null },
    requestId: { type: String, default: null },
    batchId: { type: String, default: null },
    parentResourceId: { type: Schema.Types.ObjectId, default: null },
    reason: { type: String, default: null },
    metadata: { type: Schema.Types.Mixed, default: {} },
    expireAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditEventSchema.index({ resourceType: 1, resourceId: 1, createdAt: -1 });
auditEventSchema.index({ batchId: 1 });
auditEventSchema.index({ action: 1, createdAt: -1 });
auditEventSchema.index({ actorId: 1, createdAt: -1 });
auditEventSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

auditEventSchema.plugin(paginate);

const AuditEvent = mongoose.model('AuditEvent', auditEventSchema);
module.exports = AuditEvent;
