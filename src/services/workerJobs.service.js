/* eslint-disable no-restricted-syntax, no-await-in-loop */
const config = require('../config/config');
const bookingService = require('./booking.service');
const notificationService = require('./notification.service');
const paymentService = require('./payment.service');
const giftCardPurchaseService = require('./giftCardPurchase.service');
const approvalService = require('./approval.service');
const bulkOperationService = require('./bulkOperation.service');
const exportService = require('./export.service');
const announcementService = require('./announcement.service');
const financialIntegrityService = require('./financialIntegrity.service');
const webhookService = require('./webhook.service');
const dataMaintenanceService = require('./dataMaintenance.service');
const ratingReconciliationService = require('./ratingReconciliation.service');
const outboundWebhookService = require('./outboundWebhook.service');
const { withLock } = require('../utils/jobLock');
const { runWithLease } = require('../utils/jobLeaseContext');
const { recordJobRun, recordJobFailure } = require('../utils/jobHeartbeat');
const { JOB_SCHEDULES } = require('./jobs.service');
const { JobHeartbeat } = require('../models');

const leaseMs = (options = {}) => options.leaseMs || config.worker.leaseSeconds * 1000;

const workerHandlers = {
  'expire-booking-holds': async ({ options }) => {
    const stats = await bookingService.expireHoldsDetailed(options.limit || 100, options.now || new Date());
    return {
      result: stats,
      counts: {
        claimed: stats.checked,
        succeeded: stats.succeeded,
        failed: stats.failed,
        retrying: stats.failed,
        deadLettered: 0,
        stale: stats.stale,
      },
    };
  },

  'notifications:schedule': async ({ options }) => {
    const result = await notificationService.enqueueDueBookingNotifications(options);
    return {
      result,
      counts: {
        claimed: result.checked || 0,
        succeeded: (result.reminders || 0) + (result.reviewRequests || 0),
        failed: result.failed || 0,
        retrying: result.failed || 0,
        deadLettered: 0,
        stale: result.stale || 0,
      },
    };
  },

  'notifications:send': async ({ options }) => {
    const result = await notificationService.processPending(options.limit || config.notifications.batchSize);
    return {
      result,
      counts: {
        claimed: result.processed,
        succeeded: result.sent + result.skipped,
        failed: result.failed,
        retrying: result.retry,
        deadLettered: result.failed,
        stale: result.recovered || 0,
      },
    };
  },

  'reconcile-payments': async ({ options }) => {
    const giftCardOrders = await giftCardPurchaseService.reconcilePendingOrders(options.giftCard || {});
    const paymentStats = await paymentService.reconcilePayments(options.payments);
    const stats = { ...paymentStats, giftCardOrders };
    const counts = {
      claimed: (paymentStats.checked || 0) + (giftCardOrders.checked || 0),
      succeeded: (paymentStats.succeeded || 0) + (giftCardOrders.succeeded || 0),
      failed: (paymentStats.failed || 0) + (giftCardOrders.failed || 0),
      retrying: (paymentStats.stale || 0) + (giftCardOrders.stale || 0),
      deadLettered: 0,
      stale: (paymentStats.stale || 0) + (giftCardOrders.stale || 0),
    };
    return { result: { ...stats, itemCounts: counts }, counts };
  },

  'operations:process': async ({ options }) => {
    const expiredApprovals = await approvalService.expirePending({
      now: options.now,
      limit: options.approvalLimit,
    });
    const operations = await bulkOperationService.processQueued(options.limit || 25);
    const failedOperations = (operations.failed || 0) + (operations.partially_failed || 0);
    const result = { expiredApprovals, operations };
    return {
      result,
      counts: {
        claimed: operations.started + expiredApprovals,
        succeeded: operations.completed + operations.cancelled + expiredApprovals,
        failed: failedOperations,
        retrying: 0,
        deadLettered: failedOperations,
        stale: operations.reclaimed || 0,
      },
    };
  },

  'exports:process': async () => {
    const expired = await exportService.cleanupExpired();
    const exports = await exportService.processQueued();
    const result = { expired, exports };
    return {
      result,
      counts: {
        claimed: exports.leased + expired,
        succeeded: exports.completed + expired,
        failed: exports.failed + exports.leaseLost,
        retrying: exports.reclaimed,
        deadLettered: exports.failed,
        stale: exports.reclaimed + exports.leaseLost,
      },
    };
  },

  'announcements:process': async ({ options }) => {
    const result = await announcementService.processDueAnnouncements(options);
    return {
      result,
      counts: {
        claimed: result.processed,
        succeeded: result.sent,
        failed: result.failed,
        retrying: 0,
        deadLettered: result.failed,
        stale: result.reclaimed || 0,
      },
    };
  },

  'reconcile-soft-deletes': async () => dataMaintenanceService.reconcileSoftDeletes(),

  'purge-deleted': async () => dataMaintenanceService.purgeDeleted(),

  'financial:integrity': async ({ options }) => {
    const report = await financialIntegrityService.runFinancialIntegrityReport({
      currency: options.currency || null,
      limit: options.limit || 100,
    });
    const { summary } = report;
    return {
      result: report,
      counts: {
        claimed: summary.checksRun,
        succeeded: summary.checksRun - summary.failedChecks,
        failed: summary.failedChecks,
        retrying: 0,
        deadLettered: 0,
        stale: summary.issueCount,
      },
    };
  },

  'webhooks:reclaim': async ({ options }) => {
    const result = await webhookService.reclaimStaleWebhookEvents(options);
    return {
      result,
      counts: {
        claimed: result.reclaimed || 0,
        succeeded: result.reclaimed || 0,
        failed: 0,
        retrying: 0,
        deadLettered: 0,
        stale: result.reclaimed || 0,
      },
    };
  },

  'outbound-webhooks:deliver': async ({ options }) => {
    const result = await outboundWebhookService.processDueDeliveries({ limit: options.limit || 50 });
    return {
      result,
      counts: {
        claimed: result.claimed,
        succeeded: result.delivered,
        failed: result.failed,
        retrying: result.retrying,
        deadLettered: result.deadLettered,
        stale: 0,
      },
    };
  },

  'reconcile-ratings': async ({ options }) => {
    const result = await ratingReconciliationService.reconcileRatingCaches({ batchSize: options.batchSize });
    return {
      result,
      counts: {
        claimed: result.checked,
        succeeded: result.corrected,
        failed: 0,
        retrying: 0,
        deadLettered: 0,
        stale: 0,
      },
    };
  },
};

const JOB_NAMES = Object.keys(workerHandlers);

const runJob = async (name, options = {}) => {
  const handler = workerHandlers[name];
  if (!handler) throw new Error(`Unknown worker job: ${name}`);

  try {
    const outcome = await withLock(name, leaseMs(options), async (lease) =>
      runWithLease(lease, async () => handler({ lease, options }))
    );
    if (!outcome.acquired) return { acquired: false };

    const { result, counts, summary } = outcome.result;
    await recordJobRun(name, { ...counts, summary: summary === undefined ? result : summary });
    return { acquired: true, result, counts };
  } catch (error) {
    await recordJobFailure(name, error).catch(() => {});
    throw error;
  }
};

const dueJobs = async ({ now = new Date(), names = JOB_NAMES } = {}) => {
  const heartbeats = await JobHeartbeat.find({ name: { $in: names } })
    .select('name lastRunAt')
    .lean();
  const lastRunAt = new Map(heartbeats.map((heartbeat) => [heartbeat.name, heartbeat.lastRunAt]));
  return names.filter((name) => {
    const schedule = JOB_SCHEDULES[name];
    if (!schedule) return true;
    const last = lastRunAt.get(name);
    return !last || now.getTime() - new Date(last).getTime() >= schedule.intervalSeconds * 1000;
  });
};

const runDueJobs = async ({ now = new Date(), names = JOB_NAMES, force = false } = {}) => {
  const selected = force ? names : await dueJobs({ now, names });
  const results = [];
  for (const name of selected) {
    try {
      const outcome = await runJob(name);
      results.push({ name, ...outcome, failed: Boolean(outcome.counts && outcome.counts.failed > 0) });
    } catch (error) {
      results.push({ name, acquired: true, failed: true, error: error.message });
    }
  }
  return {
    checkedAt: now,
    selected,
    results,
    failed: results.filter((entry) => entry.failed).length,
  };
};

module.exports = { JOB_NAMES, workerHandlers, runJob, dueJobs, runDueJobs };
