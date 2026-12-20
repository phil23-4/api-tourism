const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { deletionBatchService, bulkOperationService } = require('../services');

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

const restore = catchAsync(async (req, res) => {
  const operation = await bulkOperationService.createBulkOperation({
    actionKey: 'deletion_batches.restore',
    selection: { batchId: req.params.batchId },
    reason: req.body.reason || null,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', operation });
});

const purge = catchAsync(async (req, res) => {
  const operation = await bulkOperationService.createBulkOperation({
    actionKey: 'deletion_batches.purge',
    selection: { batchId: req.params.batchId },
    reason: req.body.reason || null,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', operation });
});

module.exports = { list, get, restore, purge };
