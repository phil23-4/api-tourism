const Joi = require('joi');
const httpStatus = require('http-status');
const config = require('../../config/config');
const { DeletionBatch } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { registerAction } = require('./actionRegistry');
const softDeleteService = require('../softDelete.service');

const selectionSchema = Joi.object({
  batchId: Joi.string().trim().min(1).max(100).required(),
});

const resolveItems = async ({ selection }) => {
  const exists = await DeletionBatch.exists({ batchId: selection.batchId });
  if (!exists) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Deletion batch not found', true, '', 'DELETION_BATCH_NOT_FOUND');
  }
  return [{ resourceId: selection.batchId, resourceType: 'deletion_batch' }];
};

registerAction({
  key: 'deletion_batches.restore',
  label: 'Restore deletion batch',
  description: 'Restore a soft-deleted batch through the four-eyes approval workflow.',
  resourceType: 'deletion_batch',
  permission: 'deletionBatches.manage',
  requiresApproval: true,
  requiredApprovals: 1,
  selectionSchema,
  resolveItems,
  executeItem: async ({ item, actor, requestId }) =>
    softDeleteService.restoreBatch({ batchId: item.resourceId, actor, requestId }),
});

registerAction({
  key: 'deletion_batches.purge',
  label: 'Purge deletion batch',
  description: 'Purge an eligible deletion batch through the four-eyes approval workflow.',
  resourceType: 'deletion_batch',
  permission: 'deletionBatches.manage',
  requiresApproval: true,
  requiredApprovals: 1,
  selectionSchema,
  resolveItems,
  executeItem: async ({ item, actor, requestId }) =>
    softDeleteService.purgeBatch({
      batchId: item.resourceId,
      actor,
      requestId,
      retentionDays: config.softDelete.retentionDays,
    }),
});
