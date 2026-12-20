const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { announcementInboxService } = require('../services');

const list = catchAsync(async (req, res) => {
  const inbox = await announcementInboxService.listInbox({
    userId: req.user._id,
    cursor: req.query.cursor,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...inbox });
});

const markRead = catchAsync(async (req, res) => {
  const result = await announcementInboxService.markRead({
    userId: req.user._id,
    announcementId: req.params.announcementId,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { list, markRead };
