const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { webhookAdminService } = require('../services');

const list = catchAsync(async (req, res) => {
  const events = await webhookAdminService.listEvents({
    provider: req.query.provider,
    status: req.query.status,
    type: req.query.type,
    eventId: req.query.eventId,
    payment: req.query.payment,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', webhookEvents: events });
});

const get = catchAsync(async (req, res) => {
  const event = await webhookAdminService.getEvent(req.params.webhookEventId);
  res.status(httpStatus.OK).json({ status: 'success', webhookEvent: event });
});

module.exports = { list, get };
