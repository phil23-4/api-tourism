const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { notificationAdminService } = require('../services');

const list = catchAsync(async (req, res) => {
  const notifications = await notificationAdminService.listNotifications({
    status: req.query.status,
    type: req.query.type,
    channel: req.query.channel,
    template: req.query.template,
    recipient: req.query.recipient,
    booking: req.query.booking,
    user: req.query.user,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', notifications });
});

const get = catchAsync(async (req, res) => {
  const notification = await notificationAdminService.getNotification(req.params.notificationId);
  res.status(httpStatus.OK).json({ status: 'success', notification });
});

const retry = catchAsync(async (req, res) => {
  const notification = await notificationAdminService.retryNotification({
    notificationId: req.params.notificationId,
    actor: req.user,
    requestId: req.id,
    reason: req.body.reason || null,
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', notification });
});

module.exports = { list, get, retry };
