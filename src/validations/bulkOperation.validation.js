const Joi = require('joi');
const { objectId } = require('./custom.validation');

const createBulkOperation = {
  body: Joi.object().keys({
    action: Joi.string().trim().max(100).required(),
    selection: Joi.object().unknown(true).default({}),
    options: Joi.object().unknown(true).default({}),
    reason: Joi.string().trim().max(1000).allow(null),
    dryRun: Joi.boolean().default(false),
  }),
};

const listBulkOperations = {
  query: Joi.object().keys({
    status: Joi.string().valid(
      'awaiting_approval',
      'queued',
      'running',
      'completed',
      'partially_failed',
      'failed',
      'cancelled',
      'rejected',
      'expired'
    ),
    action: Joi.string().max(100),
    requestedBy: Joi.string().custom(objectId),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const bulkOperationAction = {
  params: Joi.object().keys({
    operationId: Joi.string().custom(objectId).required(),
  }),
};

const cancelBulkOperation = {
  ...bulkOperationAction,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(1000).allow(null),
    })
    .default({}),
};

const retryBulkOperation = {
  ...bulkOperationAction,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(1000).allow(null),
    })
    .default({}),
};

module.exports = {
  createBulkOperation,
  listBulkOperations,
  bulkOperationAction,
  cancelBulkOperation,
  retryBulkOperation,
};
