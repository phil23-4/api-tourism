const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { recentlyViewedService } = require('../services');

const list = catchAsync(async (req, res) => {
  const result = await recentlyViewedService.listRecentlyViewed({
    userId: req.user._id,
    type: req.query.type,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', recentlyViewed: result.results });
});

const record = catchAsync(async (req, res) => {
  const result = await recentlyViewedService.recordView({
    userId: req.user._id,
    targetType: req.body.targetType,
    targetId: req.body.targetId,
  });
  res.status(httpStatus.OK).json({ status: 'success', viewed: result.viewed });
});

const clear = catchAsync(async (req, res) => {
  await recentlyViewedService.clearRecentlyViewed({ userId: req.user._id });
  res.status(httpStatus.NO_CONTENT).send();
});

const remove = catchAsync(async (req, res) => {
  await recentlyViewedService.removeRecentlyViewed({
    userId: req.user._id,
    targetType: req.params.targetType,
    targetId: req.params.targetId,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

module.exports = { list, record, clear, remove };
