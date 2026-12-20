const httpStatus = require('http-status');
const { Notification } = require('../models');
const ApiError = require('../utils/ApiError');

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
      .sort({ createdAt: -1 })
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

module.exports = { listNotifications, getNotification };
