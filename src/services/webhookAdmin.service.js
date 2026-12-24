const httpStatus = require('http-status');
const { WebhookEvent } = require('../models');
const ApiError = require('../utils/ApiError');

const listEvents = async ({ provider, status, type, eventId, payment, from, to, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (provider) filter.provider = provider;
  if (status) filter.status = status;
  if (type) filter.type = type;
  if (eventId) filter.eventId = eventId;
  if (payment) filter.payment = payment;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = from;
    if (to) filter.createdAt.$lt = to;
  }
  const [results, totalResults, statusRows] = await Promise.all([
    WebhookEvent.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    WebhookEvent.countDocuments(filter),
    WebhookEvent.aggregate([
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

const getEvent = async (webhookEventId) => {
  const event = await WebhookEvent.findById(webhookEventId)
    .select('+payload')
    .populate(
      'payment',
      'reference status amountMinor receivedAmountMinor refundedAmountMinor currency provider providerPaymentId'
    );
  if (!event) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Webhook event not found', true, '', 'WEBHOOK_EVENT_NOT_FOUND');
  }
  return event;
};

module.exports = { listEvents, getEvent };
