const {
  AuditEvent,
  Booking,
  Notification,
  Payment,
  Payout,
  PayoutAccount,
  RestoreRequest,
  Review,
  ReviewReport,
  User,
} = require('../models');
const roleService = require('./role.service');

const toCountMap = (rows) => Object.fromEntries(rows.filter((row) => row._id).map((row) => [row._id, row.count]));

const groupCounts = (model, pipeline = []) =>
  model.aggregate([...pipeline, { $group: { _id: '$status', count: { $sum: 1 } } }]);

const recentAuditEvents = (limit = 10) => AuditEvent.find().sort({ createdAt: -1 }).limit(limit);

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
      .sort({ createdAt: -1 })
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

module.exports = { getSummary, getNotifications };
