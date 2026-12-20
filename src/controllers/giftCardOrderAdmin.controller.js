const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { giftCardPurchaseService } = require('../services');

const listExceptions = catchAsync(async (req, res) => {
  const exceptions = await giftCardPurchaseService.listReversalExceptions({
    status: req.query.status,
    order: req.query.order,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', exceptions });
});

const resolveException = catchAsync(async (req, res) => {
  const exception = await giftCardPurchaseService.resolveReversalException({
    exceptionId: req.params.exceptionId,
    resolution: req.body.resolution,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', exception });
});

module.exports = { listExceptions, resolveException };
