const httpStatus = require('http-status');
const { SupportMessage, SupportTicket } = require('../models');
const ApiError = require('../utils/ApiError');

const listTickets = async ({
  status,
  category,
  priority,
  source,
  assignee,
  user,
  booking,
  email,
  from,
  to,
  page = 1,
  limit = 25,
} = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (category) filter.category = category;
  if (priority) filter.priority = priority;
  if (source) filter.source = source;
  if (assignee) filter.assignee = assignee;
  if (user) filter.user = user;
  if (booking) filter.booking = booking;
  if (email) filter['requester.email'] = String(email).trim().toLowerCase();
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = from;
    if (to) filter.createdAt.$lt = to;
  }
  const [results, totalResults] = await Promise.all([
    SupportTicket.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('assignee', 'username email role')
      .populate('user', 'username email role')
      .lean(),
    SupportTicket.countDocuments(filter),
  ]);
  const ticketIds = results.map((ticket) => ticket._id);
  const stats = ticketIds.length
    ? await SupportMessage.aggregate([
        { $match: { ticket: { $in: ticketIds } } },
        { $sort: { createdAt: 1, _id: 1 } },
        {
          $group: {
            _id: '$ticket',
            count: { $sum: 1 },
            last: {
              $last: {
                direction: '$direction',
                channel: '$channel',
                body: '$body',
                createdAt: '$createdAt',
              },
            },
          },
        },
      ])
    : [];
  const statsByTicket = new Map(stats.map((stat) => [String(stat._id), stat]));
  return {
    results: results.map((ticket) => {
      const stat = statsByTicket.get(String(ticket._id));
      return {
        ...ticket,
        messageCount: stat ? stat.count : 0,
        lastMessage: stat ? { ...stat.last, body: String(stat.last.body || '').slice(0, 240) } : null,
      };
    }),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getTicket = async ({ ticketId, messagesPage = 1, messagesLimit = 50 } = {}) => {
  const ticket = await SupportTicket.findById(ticketId)
    .populate('assignee', 'username email role')
    .populate('user', 'username email role')
    .populate('booking', 'status paymentStatus totalPriceMinor currency departureDate')
    .populate('tour', 'name slug');
  if (!ticket) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Support ticket not found', true, '', 'SUPPORT_TICKET_NOT_FOUND');
  }
  const safePage = Math.max(1, Number(messagesPage) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(messagesLimit) || 50));
  const [messages, totalResults] = await Promise.all([
    SupportMessage.find({ ticket: ticket._id })
      .sort({ createdAt: 1, _id: 1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('author', 'username email role')
      .populate('notification', 'status type channel recipient'),
    SupportMessage.countDocuments({ ticket: ticket._id }),
  ]);
  return {
    ticket,
    messages: {
      results: messages,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(totalResults / safeLimit),
      totalResults,
    },
  };
};

module.exports = { listTickets, getTicket };
