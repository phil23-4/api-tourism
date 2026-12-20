const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { supportReadService } = require('../services');

const list = catchAsync(async (req, res) => {
  const tickets = await supportReadService.listTickets({
    status: req.query.status,
    category: req.query.category,
    priority: req.query.priority,
    source: req.query.source,
    assignee: req.query.assignee,
    user: req.query.user,
    booking: req.query.booking,
    email: req.query.email,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', tickets });
});

const get = catchAsync(async (req, res) => {
  const result = await supportReadService.getTicket({
    ticketId: req.params.ticketId,
    messagesPage: req.query.messagesPage,
    messagesLimit: req.query.messagesLimit,
  });
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { list, get };
