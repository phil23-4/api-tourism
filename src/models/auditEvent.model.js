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
        'payment.created',
        'payment.succeeded',
        'payment.failed',
        'payment.cancelled',
        'payment.captured',
        'payment.refunded',
        'refund.created',
        'refund.completed',
        'refund.failed',
        'payout.created',
        'payout.paid',
        'payout.failed',
        'payout_account.created',
        'payout_account.onboarding_started',
        'payout_account.updated',
        'auth.registered',
        'auth.registration_attempted',
        'auth.login_succeeded',
        'auth.login_failed',
        'auth.logged_out',
        'auth.token_refreshed',
        'auth.refresh_token_reuse_detected',
        'auth.password_reset_requested',
        'auth.password_reset_completed',
        'auth.password_changed',
        'auth.verification_email_sent',
        'auth.email_verified',
        'auth.account_restore_requested',
        'auth.account_restore_confirmed',
        'auth.session_revoked',
        'auth.sessions_revoked',
        'user.created',
        'user.updated',
        'user.role_changed',
        'user.password_reset_requested',
        'user.session_revoked',
        'user.sessions_revoked',
        'user.deactivated',
        'profile.updated',
        'review.reported',
        'review.report_resolved',
        'review.moderated',
      ],
    },
    resourceType: {
      type: String,
      required: true,
      enum: [
        'user',
        'profile',
        'attraction',
        'tour',
        'destination',
        'review',
        'review_report',
        'booking',
        'payment',
        'refund',
        'payout',
        'payout_account',
        'session',
      ],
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
