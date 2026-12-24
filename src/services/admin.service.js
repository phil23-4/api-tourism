const httpStatus = require('http-status');
const {
  ApprovalRequest,
  AuditEvent,
  Booking,
  ExportJob,
  Notification,
  Payment,
  Payout,
  PayoutAccount,
  RestoreRequest,
  Review,
  ReviewReport,
  SupportTicket,
  User,
  WebhookEvent,
} = require('../models');
const ApiError = require('../utils/ApiError');
const roleService = require('./role.service');
const jobsService = require('./jobs.service');
const { SUPPORT_TICKET_STATUSES } = require('../models/supportTicket.model');
const { WEBHOOK_EVENT_STATUSES } = require('../models/webhookEvent.model');

const { JOB_STATUSES } = jobsService;

const APPROVAL_EXPIRING_SOON_MS = 24 * 60 * 60 * 1000;
const OPEN_SUPPORT_STATUSES = ['new', 'open', 'pending'];

const toCountMap = (rows) => Object.fromEntries(rows.filter((row) => row._id).map((row) => [row._id, row.count]));

const groupCounts = (model, pipeline = []) =>
  model.aggregate([...pipeline, { $group: { _id: '$status', count: { $sum: 1 } } }]);

const recentAuditEvents = (limit = 10) => AuditEvent.find().sort({ createdAt: -1, _id: -1 }).limit(limit);

/**
 * Aggregate the operational counters shown on the admin dashboard.
 * @returns {Promise<Object>}
 */
const getSummary = async () => {
  const roleDefinitions = await roleService.listRoles();
  const [
    totalUsers,
    roleCounts,
    pendingReports,
    flaggedReviews,
    hiddenReviews,
    totalReviews,
    pendingRestores,
    bookingStatuses,
    paymentStatuses,
    payoutStatuses,
    totalPayoutAccounts,
    activePayoutAccounts,
    restrictedPayoutAccounts,
    pendingNotifications,
    failedNotifications,
    processingNotifications,
    recentActivity,
  ] = await Promise.all([
    User.countDocuments({}),
    Promise.resolve(roleDefinitions.map((role) => ({ role: role.key, count: role.userCount }))),
    ReviewReport.countDocuments({ status: 'pending' }),
    Review.countDocuments({ status: 'flagged' }),
    Review.countDocuments({ status: 'hidden' }),
    Review.countDocuments({}),
    RestoreRequest.countDocuments({ status: 'pending' }),
    groupCounts(Booking),
    groupCounts(Payment),
    groupCounts(Payout),
    PayoutAccount.countDocuments({}),
    PayoutAccount.countDocuments({ status: 'active' }),
    PayoutAccount.countDocuments({ status: 'restricted' }),
    Notification.countDocuments({ status: 'pending' }),
    Notification.countDocuments({ status: 'failed' }),
    Notification.countDocuments({ status: 'processing' }),
    recentAuditEvents(10),
  ]);

  const bookingsByStatus = toCountMap(bookingStatuses);
  const paymentsByStatus = toCountMap(paymentStatuses);
  const payoutsByStatus = toCountMap(payoutStatuses);

  return {
    users: {
      total: totalUsers,
      byRole: roleCounts.reduce((result, entry) => ({ ...result, [entry.role]: entry.count }), {}),
    },
    reviews: {
      total: totalReviews,
      pendingReports,
      flagged: flaggedReviews,
      hidden: hiddenReviews,
    },
    restoreRequests: { pending: pendingRestores },
    bookings: {
      total: Object.values(bookingsByStatus).reduce((sum, count) => sum + count, 0),
      byStatus: bookingsByStatus,
    },
    payments: {
      total: Object.values(paymentsByStatus).reduce((sum, count) => sum + count, 0),
      byStatus: paymentsByStatus,
    },
    payouts: {
      total: Object.values(payoutsByStatus).reduce((sum, count) => sum + count, 0),
      byStatus: payoutsByStatus,
      accounts: {
        total: totalPayoutAccounts,
        active: activePayoutAccounts,
        restricted: restrictedPayoutAccounts,
      },
    },
    notifications: {
      pending: pendingNotifications,
      failed: failedNotifications,
      processing: processingNotifications,
    },
    recentActivity,
  };
};

const countByStatus = async (model, statuses, filter = {}) => {
  const counts = await Promise.all(statuses.map((status) => model.countDocuments({ ...filter, status })));
  return Object.fromEntries(statuses.map((status, index) => [status, counts[index]]));
};

const loadApprovalCounters = async (now) => {
  const expiringBefore = new Date(now.getTime() + APPROVAL_EXPIRING_SOON_MS);
  const [pending, expiringSoon] = await Promise.all([
    ApprovalRequest.countDocuments({ status: 'pending' }),
    ApprovalRequest.countDocuments({
      status: 'pending',
      expiresAt: { $gt: now, $lte: expiringBefore },
    }),
  ]);
  return { pending, expiringSoon };
};

const loadSupportCounters = async () => {
  const [byStatus, unassigned] = await Promise.all([
    countByStatus(SupportTicket, SUPPORT_TICKET_STATUSES),
    SupportTicket.countDocuments({ assignee: null, status: { $in: OPEN_SUPPORT_STATUSES } }),
  ]);
  return { unassigned, byStatus };
};

const loadWebhookCounters = async () => ({
  byStatus: await countByStatus(WebhookEvent, WEBHOOK_EVENT_STATUSES),
});

const loadExportCounters = async () => ({
  byStatus: await countByStatus(ExportJob, ExportJob.EXPORT_STATUSES),
});

const loadJobCounters = async () => {
  const { summary, locks } = await jobsService.listJobs();
  return {
    byStatus: Object.fromEntries(JOB_STATUSES.map((status) => [status, summary[status] || 0])),
    activeLocks: locks.filter((lock) => lock.active).length,
  };
};

const overviewFacets = [
  { key: 'approvals', permission: 'approvals.read', load: loadApprovalCounters },
  { key: 'support', permission: 'support.read', load: loadSupportCounters },
  { key: 'webhooks', permission: 'webhooks.read', load: loadWebhookCounters },
  { key: 'exports', permission: 'exports.read', load: loadExportCounters },
  { key: 'jobs', permission: 'jobs.read', load: loadJobCounters },
];

/**
 * Build only the overview counters the actor may read. Counts are independent
 * snapshots taken around the same timestamp.
 *
 * @param {{_id?: unknown, role?: string}|null} actor
 * @returns {Promise<{generatedAt: Date, counters: Object}>}
 */
const getOverviewCounters = async (actor) => {
  const granted = await roleService.getUserPermissions(actor);
  const allowed = overviewFacets.filter((facet) => granted.has(facet.permission));
  if (!allowed.length) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
  }
  const generatedAt = new Date();
  const entries = await Promise.all(allowed.map(async (facet) => [facet.key, await facet.load(generatedAt)]));
  return { generatedAt, counters: Object.fromEntries(entries) };
};

/**
 * Admin notification/activity feed derived from the append-only audit trail.
 * @param {Object} options
 * @returns {Promise<Object>}
 */
const getNotifications = async ({ page = 1, limit = 20 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const [results, totalResults] = await Promise.all([
    AuditEvent.find()
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    AuditEvent.countDocuments({}),
  ]);
  return {
    results,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

module.exports = { getSummary, getOverviewCounters, getNotifications };
