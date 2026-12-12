const mongoose = require('mongoose');

const { Schema } = mongoose;

const auditEventSchema = new Schema(
  {
    action: {
      type: String,
      required: true,
      enum: [
        'content.deleted',
        'content.restored',
        'content.purged',
        'restore.requested',
        'restore.approved',
        'restore.rejected',
        'restore.cancelled',
        'user.deleted',
        'user.anonymized',
        'booking.created',
        'booking.confirmed',
        'booking.cancelled',
        'booking.completed',
        'booking.no_show',
        'booking.expired',
        'payment.succeeded',
        'payment.failed',
        'payment.refunded',
      ],
    },
    resourceType: {
      type: String,
      required: true,
      enum: ['user', 'profile', 'attraction', 'tour', 'destination', 'review', 'booking'],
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

const AuditEvent = mongoose.model('AuditEvent', auditEventSchema);
module.exports = AuditEvent;
