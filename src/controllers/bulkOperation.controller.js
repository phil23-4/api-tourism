const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { bulkOperationService } = require('../services');

const create = catchAsync(async (req, res) => {
  const result = await bulkOperationService.createBulkOperation({
    actionKey: req.body.action,
    selection: req.body.selection,
    options: req.body.options,
    reason: req.body.reason || null,
    actor: req.user,
    requestId: req.id,
    dryRun: req.body.dryRun || false,
  });
  if (result.preview) {
    return res.status(httpStatus.OK).json({ status: 'success', preview: result });
  }
  return res.status(httpStatus.ACCEPTED).json({ status: 'success', operation: result });
});

const getActions = catchAsync(async (req, res) => {
  const actions = await bulkOperationService.listActionCatalogue({ actor: req.user });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', actions });
});

const list = catchAsync(async (req, res) => {
  const operations = await bulkOperationService.listOperations({
    status: req.query.status,
    action: req.query.action,
    requestedBy: req.query.requestedBy,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', operations });
});

const get = catchAsync(async (req, res) => {
  const { operation, items } = await bulkOperationService.getOperation(req.params.operationId);
  res.status(httpStatus.OK).json({ status: 'success', operation, items });
});

const retry = catchAsync(async (req, res) => {
  const result = await bulkOperationService.retryFailedItems({
    operationId: req.params.operationId,
    actor: req.user,
    requestId: req.id,
    reason: req.body.reason || null,
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', ...result });
});

const cancel = catchAsync(async (req, res) => {
  const operation = await bulkOperationService.cancelOperation({
    operationId: req.params.operationId,
    actor: req.user,
    reason: req.body.reason || null,
    requestId: req.id,
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', operation });
});

module.exports = { create, getActions, list, get, retry, cancel };
