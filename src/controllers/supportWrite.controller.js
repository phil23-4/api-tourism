const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { supportService } = require('../services');

const reply = catchAsync(async (req, res) => {
  const result = await supportService.replyToTicket({
    ticketId: req.params.ticketId,
    actor: req.user,
    body: req.body.body,
    subject: req.body.subject || null,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', ...result });
});

const update = catchAsync(async (req, res) => {
  const ticket = await supportService.updateTicketWorkflow({
    ticketId: req.params.ticketId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', ticket });
});

module.exports = { reply, update };
