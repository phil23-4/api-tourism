const httpStatus = require('http-status');
const config = require('../config/config');
const { Notification } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');

const listNotifications = async ({
  status,
  type,
  channel,
  template,
  recipient,
  booking,
  user,
  from,
  to,
  page = 1,
  limit = 25,
} = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (type) filter.type = type;
  if (channel) filter.channel = channel;
  if (template) filter.template = template;
  if (recipient) filter.recipient = String(recipient).trim().toLowerCase();
  if (booking) filter.booking = booking;
  if (user) filter.user = user;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = from;
    if (to) filter.createdAt.$lt = to;
  }
  const [results, totalResults, statusRows] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .select('-payload'),
    Notification.countDocuments(filter),
    Notification.aggregate([
      { $match: Object.fromEntries(Object.entries(filter).filter(([key]) => key !== 'status')) },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
  ]);
  return {
    results,
    summary: Object.fromEntries(statusRows.map((row) => [row._id, row.count])),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getNotification = async (notificationId) => {
  const notification = await Notification.findById(notificationId)
    .populate('booking', 'status paymentStatus totalPriceMinor currency departureDate')
    .populate('user', 'username email role');
  if (!notification) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Notification not found', true, '', 'NOTIFICATION_NOT_FOUND');
  }
  return notification;
};

const retryNotification = async ({ notificationId, actor, requestId = null, reason = null }) => {
  const previous = await Notification.findById(notificationId).select('status lastError attempts maxAttempts').lean();
  if (!previous) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Notification not found', true, '', 'NOTIFICATION_NOT_FOUND');
  }
  if (previous.status !== 'failed') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only failed notifications can be retried',
      true,
      '',
      'NOTIFICATION_NOT_RETRYABLE'
    );
  }
  const now = new Date();
  const notification = await Notification.findOneAndUpdate(
    { _id: notificationId, status: 'failed' },
    {
      $set: {
        status: 'pending',
        nextAttemptAt: now,
        lockedAt: null,
        lockId: null,
        lastError: null,
        lastRetryAt: now,
        maxAttempts: previous.attempts + config.notifications.maxAttempts,
      },
      $inc: { retryCount: 1 },
    },
    { returnDocument: 'after' }
  );
  if (!notification) {
    throw new ApiError(httpStatus.CONFLICT, 'Notification changed concurrently', true, '', 'NOTIFICATION_NOT_RETRYABLE');
  }
  await auditService.recordAuditSafe({
    action: 'notification.retried',
    resourceType: 'notification',
    resourceId: notification._id,
    actor,
    requestId,
    reason,
    metadata: {
      type: notification.type,
      channel: notification.channel,
      previousAttempts: previous.attempts,
      previousError: previous.lastError || null,
    },
  });
  return notification;
};

module.exports = { listNotifications, getNotification, retryNotification };
