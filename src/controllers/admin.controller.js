const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { adminService } = require('../services');

const getSummary = catchAsync(async (req, res) => {
  const summary = await adminService.getSummary();
  res.status(httpStatus.OK).json({ status: 'success', summary });
});

const getNotifications = catchAsync(async (req, res) => {
  const notifications = await adminService.getNotifications({
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', notifications });
});

const getOverview = catchAsync(async (req, res) => {
  const overview = await adminService.getOverviewCounters(req.user);
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', overview });
});

module.exports = { getSummary, getOverview, getNotifications };
