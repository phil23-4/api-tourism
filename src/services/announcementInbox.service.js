const httpStatus = require('http-status');
const mongoose = require('mongoose');
const { AnnouncementDelivery } = require('../models');
const ApiError = require('../utils/ApiError');

const invalidCursor = () => new ApiError(httpStatus.BAD_REQUEST, 'Invalid inbox cursor', true, '', 'INVALID_INBOX_CURSOR');

const encodeCursor = (delivery) =>
  Buffer.from(JSON.stringify({ deliveredAt: delivery.deliveredAt.toISOString(), id: String(delivery._id) })).toString(
    'base64url'
  );

const decodeCursor = (cursor) => {
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const deliveredAt = new Date(value.deliveredAt);
    if (Number.isNaN(deliveredAt.getTime()) || !mongoose.isValidObjectId(value.id)) throw invalidCursor();
    return { deliveredAt, id: new mongoose.Types.ObjectId(value.id) };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalidCursor();
  }
};

const inboxView = (delivery) => ({
  id: String(delivery._id),
  announcementId: delivery.announcement && delivery.announcement._id ? String(delivery.announcement._id) : null,
  title: delivery.announcement ? delivery.announcement.title : null,
  body: delivery.announcement ? delivery.announcement.body : null,
  deliveredAt: delivery.deliveredAt,
  readAt: delivery.readAt,
});

const unreadCount = (userId) => AnnouncementDelivery.countDocuments({ user: userId, readAt: null });

const listInbox = async ({ userId, cursor = null, limit = 20 } = {}) => {
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const filter = { user: userId };
  if (cursor) {
    const decoded = decodeCursor(cursor);
    filter.$or = [
      { deliveredAt: { $lt: decoded.deliveredAt } },
      { deliveredAt: decoded.deliveredAt, _id: { $lt: decoded.id } },
    ];
  }
  const docs = await AnnouncementDelivery.find(filter)
    .sort({ deliveredAt: -1, _id: -1 })
    .limit(safeLimit + 1)
    .populate('announcement', 'title body')
    .lean();
  const hasMore = docs.length > safeLimit;
  const results = docs.slice(0, safeLimit);
  return {
    results: results.map(inboxView),
    nextCursor: hasMore ? encodeCursor(results[results.length - 1]) : null,
    unreadCount: await unreadCount(userId),
  };
};

const markRead = async ({ userId, announcementId }) => {
  const delivery = await AnnouncementDelivery.findOne({ user: userId, announcement: announcementId }).populate(
    'announcement',
    'title body'
  );
  if (!delivery) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Announcement inbox item not found', true, '', 'INBOX_ITEM_NOT_FOUND');
  }
  if (!delivery.readAt) {
    delivery.readAt = new Date();
    await delivery.save();
  }
  return { delivery: inboxView(delivery), unreadCount: await unreadCount(userId) };
};

module.exports = { listInbox, markRead, _internal: { inboxView, encodeCursor, decodeCursor } };
