const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { deletionBatchService } = require('../services');

const list = catchAsync(async (req, res) => {
  const batches = await deletionBatchService.listBatches({
    status: req.query.status,
    rootResourceType: req.query.rootResourceType,
    actorId: req.query.actorId,
    from: req.query.from,
    to: req.query.to,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', batches });
});

const get = catchAsync(async (req, res) => {
  const detail = await deletionBatchService.getBatch(req.params.batchId);
  res.status(httpStatus.OK).json({ status: 'success', ...detail });
});

module.exports = { list, get };
