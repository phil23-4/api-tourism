const config = require('../config/config');
const {
  Announcement,
  ApprovalRequest,
  Attraction,
  Booking,
  BulkOperation,
  DeletionBatch,
  Destination,
  ExportJob,
  GiftCardOrder,
  JobHeartbeat,
  Notification,
  OutboundWebhookDelivery,
  Payment,
  Profile,
  ReconciliationException,
  Refund,
  Review,
  Tour,
  User,
  WebhookEvent,
} = require('../models');

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

const dueBookingNotificationFilter = (now) => {
  const reminderCutoff = new Date(now.getTime() + config.notifications.reminderHoursBeforeDeparture * 60 * MINUTE);
  const reviewCutoff = new Date(now.getTime() - config.notifications.reviewRequestDelayHours * 60 * MINUTE);
  return {
    $or: [
      { status: 'confirmed', reminderSentAt: null, departureDate: { $gte: now, $lte: reminderCutoff } },
      { status: 'completed', reviewRequestedAt: null, completedAt: { $lte: reviewCutoff } },
    ],
  };
};

const paymentReconcileBacklog = async (now) => {
  const cutoff = new Date(now.getTime() - config.payments.reconcileStaleMinutes * MINUTE);
  const lookbackStart = new Date(now.getTime() - 7 * DAY);
  const stalePayment = { lastSyncedAt: { $lte: cutoff } };
  const stalePaymentMissing = { lastSyncedAt: null };
  const payments = await Payment.countDocuments({
    createdAt: { $lte: cutoff },
    $and: [
      {
        $or: [
          { status: { $in: ['requires_payment', 'requires_action', 'processing', 'requires_capture'] } },
          { status: 'requires_reconciliation' },
          {
            status: { $in: ['failed', 'cancelled'] },
            providerPaymentId: { $type: 'string' },
            createdAt: { $gte: lookbackStart },
          },
        ],
      },
      { $or: [stalePaymentMissing, stalePayment] },
    ],
  });
  const refunds = await Refund.countDocuments({
    provider: 'stripe',
    createdAt: { $lte: cutoff },
    $or: [
      { status: { $in: ['pending', 'requires_reconciliation'] } },
      { status: 'failed', providerRefundId: { $type: 'string' }, createdAt: { $gte: lookbackStart } },
    ],
  });
  const giftCardOrders = await GiftCardOrder.countDocuments({
    $or: [
      { status: 'pending_payment', providerPaymentId: { $ne: null } },
      { status: 'paid', giftCard: null },
    ],
    createdAt: { $lte: new Date(now.getTime() - 5 * MINUTE) },
  });
  return payments + refunds + giftCardOrders;
};

const backlogQueries = {
  'expire-booking-holds': (now) =>
    Booking.countDocuments({ status: 'pending', holdExpiresAt: { $lte: now }, capacityReleasedAt: null }),
  'notifications:schedule': (now) => Booking.countDocuments(dueBookingNotificationFilter(now)),
  'notifications:send': (now) => Notification.countDocuments({ status: 'pending', nextAttemptAt: { $lte: now } }),
  'reconcile-payments': paymentReconcileBacklog,
  'operations:process': (now) =>
    BulkOperation.countDocuments({ status: 'queued' }).then(
      async (queued) =>
        queued +
        (await BulkOperation.countDocuments({ status: 'running' })) +
        (await ApprovalRequest.countDocuments({ status: 'pending', expiresAt: { $lte: now } }))
    ),
  'exports:process': (now) =>
    ExportJob.countDocuments({ $or: [{ status: 'queued' }, { status: 'processing', leaseExpiresAt: { $lte: now } }] }),
  'announcements:process': (now) =>
    Announcement.countDocuments({
      $or: [{ status: 'scheduled', scheduledAt: { $lte: now } }, { status: 'sending' }],
    }),
  'reconcile-soft-deletes': async () => {
    const staleBefore = new Date(Date.now() - 5 * MINUTE);
    const batches = await DeletionBatch.countDocuments({
      $or: [{ status: 'failed' }, { status: 'in_progress', createdAt: { $lt: staleBefore } }],
    });
    const [destinations, attractions, tours, users] = await Promise.all([
      Destination.countDocuments({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true }),
      Attraction.countDocuments({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true }),
      Tour.countDocuments({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true }),
      User.countDocuments({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true }),
    ]);
    return batches + destinations + attractions + tours + users;
  },
  'reconcile-ratings': async () => 0,
  'purge-deleted': (now) => {
    const cutoff = new Date(now.getTime() - config.softDelete.retentionDays * DAY);
    return Promise.all(
      [User, Profile, Attraction, Tour, Destination, Review].map((model) =>
        model.countDocuments({ deletedAt: { $lte: cutoff } }).setOptions({ includeDeleted: true })
      )
    ).then((counts) => counts.reduce((sum, count) => sum + count, 0));
  },
  'financial:integrity': async () => 0,
  'backup:mongodb': async () => 0,
  'outbound-webhooks:deliver': (now) =>
    OutboundWebhookDelivery.countDocuments({
      $or: [
        { status: { $in: ['pending', 'retrying'] }, nextAttemptAt: { $lte: now } },
        { status: 'processing', lockedUntil: { $lte: now } },
      ],
    }),
  'webhooks:reclaim': (now) => {
    const staleBefore = new Date(now.getTime() - 5 * MINUTE);
    return WebhookEvent.countDocuments({
      status: 'processing',
      $or: [{ processingExpiresAt: { $lte: now } }, { processingExpiresAt: null, updatedAt: { $lte: staleBefore } }],
    });
  },
};

const deadLetterQueries = {
  'notifications:send': () => Notification.countDocuments({ status: 'failed' }),
  'operations:process': () => BulkOperation.countDocuments({ status: { $in: ['failed', 'partially_failed'] } }),
  'exports:process': () => ExportJob.countDocuments({ status: 'failed' }),
  'announcements:process': () => Announcement.countDocuments({ status: 'failed' }),
  'reconcile-soft-deletes': () => DeletionBatch.countDocuments({ status: 'failed' }),
  'webhooks:reclaim': () => WebhookEvent.countDocuments({ status: 'failed' }),
  'outbound-webhooks:deliver': () => OutboundWebhookDelivery.countDocuments({ status: 'dead_letter' }),
  'reconcile-payments': () => ReconciliationException.countDocuments({ status: 'open' }),
  'backup:mongodb': () => JobHeartbeat.countDocuments({ name: 'backup:mongodb', lastRunStatus: 'failed' }),
};

const countWorkerBacklog = async ({ now = new Date() } = {}) => {
  const names = Object.keys(backlogQueries);
  const [backlog, deadLetters] = await Promise.all([
    Promise.all(names.map(async (name) => [name, await backlogQueries[name](now)])),
    Promise.all(names.map(async (name) => [name, deadLetterQueries[name] ? await deadLetterQueries[name]() : 0])),
  ]);
  return {
    backlog: Object.fromEntries(backlog),
    deadLetters: Object.fromEntries(deadLetters),
  };
};

module.exports = { countWorkerBacklog };
