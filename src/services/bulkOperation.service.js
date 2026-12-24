/* eslint-disable no-await-in-loop */
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const crypto = require('crypto');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
const config = require('../config/config');
const { BulkOperation, BulkOperationItem, User } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');
const approvalService = require('./approval.service');
const roleService = require('./role.service');
const actionRegistry = require('./operations/actionRegistry');
require('./operations/deletionBatch.actions');

const idOf = (value) => (value ? String(value._id || value.id || value) : null);

const validateWithSchema = (schema, value, label, errorCode) => {
  if (!schema) return value;
  const { error, value: validated } = schema.validate(value, {
    abortEarly: false,
    stripUnknown: true,
    convert: true,
  });
  if (error) {
    throw new ApiError(httpStatus.BAD_REQUEST, `${label}: ${error.details[0].message}`, true, '', errorCode);
  }
  return validated;
};

const assertCanUseAction = async (actor, action) => {
  if (action.permission && !(await roleService.userHasPermissions(actor, [action.permission]))) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
  }
};

const evaluateApproval = async (action, context) => {
  if (typeof action.requiresApproval !== 'function') return Boolean(action.requiresApproval);
  return Boolean(await action.requiresApproval(context));
};

const normalizeItems = (action, resolved) => {
  if (!Array.isArray(resolved)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Bulk action resolveItems must return an array',
      true,
      '',
      'INVALID_BULK_ITEMS'
    );
  }
  const unique = new Map();
  resolved.forEach((item) => {
    if (!item || item.resourceId === undefined || item.resourceId === null || item.resourceId === '') {
      throw new ApiError(httpStatus.BAD_REQUEST, 'Each bulk item requires a resourceId', true, '', 'INVALID_BULK_ITEM');
    }
    if (item.resourceType && item.resourceType !== action.resourceType) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        `Bulk action ${action.key} cannot target resource type ${item.resourceType}`,
        true,
        '',
        'INVALID_BULK_ITEM'
      );
    }
    const resourceId = String(item.resourceId);
    unique.set(resourceId, {
      resourceType: action.resourceType,
      resourceId,
      input: item.input === undefined ? {} : item.input,
    });
  });
  const items = [...unique.values()];
  if (!items.length) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Bulk operation matched no records', true, '', 'BULK_OPERATION_EMPTY');
  }
  if (items.length > action.maxItems) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Bulk operation supports at most ${action.maxItems} items`,
      true,
      '',
      'BULK_OPERATION_TOO_LARGE'
    );
  }
  return items;
};

const createBulkOperation = async ({
  actionKey,
  selection = {},
  options = {},
  reason = null,
  actor,
  requestId = null,
  dryRun = false,
}) => {
  const action = actionRegistry.requireAction(actionKey);
  await assertCanUseAction(actor, action);
  const safeSelection = validateWithSchema(action.selectionSchema, selection, 'selection', 'INVALID_BULK_SELECTION');
  const safeOptions = validateWithSchema(action.optionsSchema, options, 'options', 'INVALID_BULK_OPTIONS');
  const resolved = await action.resolveItems({ selection: safeSelection, options: safeOptions, actor });
  const items = normalizeItems(action, resolved);
  const requiresApproval = await evaluateApproval(action, {
    selection: safeSelection,
    options: safeOptions,
    itemCount: items.length,
    actor,
  });

  if (dryRun) {
    return {
      preview: true,
      action: actionKey,
      resourceType: action.resourceType,
      requiresApproval,
      itemCount: items.length,
      items: items.map(({ resourceType, resourceId }) => ({ resourceType, resourceId })),
    };
  }

  const operationId = new mongoose.Types.ObjectId();
  const itemDocs = items.map((item) => ({
    _id: new mongoose.Types.ObjectId(),
    bulkOperation: operationId,
    resourceType: item.resourceType,
    resourceId: item.resourceId,
    input: item.input,
  }));
  const operation = await BulkOperation.create({
    _id: operationId,
    action: actionKey,
    resourceType: action.resourceType,
    requestedBy: idOf(actor),
    selection: safeSelection,
    options: safeOptions,
    reason,
    status: requiresApproval ? 'awaiting_approval' : 'queued',
    requiresApproval,
    totalItems: items.length,
    requestId,
  });

  try {
    await BulkOperationItem.insertMany(itemDocs);
  } catch (error) {
    await BulkOperation.deleteOne({ _id: operation._id });
    throw error;
  }

  if (requiresApproval) {
    try {
      const approval = await approvalService.createApproval({
        action: actionKey,
        resourceType: 'bulk_operation',
        resourceIds: [operation._id],
        operation: operation._id,
        payload: {
          action: actionKey,
          resourceType: action.resourceType,
          selection: safeSelection,
          options: safeOptions,
          itemIds: itemDocs.map((item) => String(item._id)),
        },
        requestedBy: actor,
        reason,
        requiredApprovals: action.requiredApprovals,
        ttlHours: action.approvalTtlHours,
        metadata: { itemCount: items.length },
      });
      operation.approval = approval._id;
      await operation.save();
    } catch (error) {
      await Promise.all([
        BulkOperationItem.deleteMany({ bulkOperation: operation._id }),
        BulkOperation.deleteOne({ _id: operation._id }),
      ]);
      throw error;
    }
  }

  await auditService.recordAuditSafe({
    action: 'bulk_operation.created',
    resourceType: 'bulk_operation',
    resourceId: operation._id,
    actor,
    requestId,
    reason,
    metadata: {
      action: actionKey,
      itemCount: items.length,
      requiresApproval,
      status: operation.status,
    },
  });
  return operation;
};

const getOperation = async (operationId) => {
  const operation = await BulkOperation.findById(operationId)
    .populate('requestedBy', 'username email role')
    .populate('approvedBy', 'username email role')
    .populate('approval');
  if (!operation) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Bulk operation not found', true, '', 'BULK_OPERATION_NOT_FOUND');
  }
  const items = await BulkOperationItem.find({ bulkOperation: operation._id }).sort({ createdAt: 1, _id: 1 });
  return { operation, items };
};

const listOperations = async ({ status, action, requestedBy, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (action) filter.action = action;
  if (requestedBy) filter.requestedBy = requestedBy;
  const [results, totalResults] = await Promise.all([
    BulkOperation.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('requestedBy', 'username email role')
      .populate('approval'),
    BulkOperation.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const listActionCatalogue = async ({ actor }) => {
  const granted = await roleService.getUserPermissions(actor);
  return actionRegistry.listActions().filter((action) => action.permissions.every((permission) => granted.has(permission)));
};

const claimNextOperation = () => {
  const now = new Date();
  const leaseOwner = crypto.randomUUID();
  return BulkOperation.findOneAndUpdate(
    // A running operation from an earlier job-lease holder is stale: the
    // worker runtime never allows two live job leases for the same job. The
    // global lease write guard prevents the old holder from writing again.
    { status: { $in: ['queued', 'running'] } },
    {
      $set: {
        status: 'running',
        startedAt: now,
        finishedAt: null,
        lastError: null,
        leaseOwner,
        leaseExpiresAt: new Date(now.getTime() + config.worker.leaseSeconds * 1000),
      },
      $inc: { attempts: 1 },
    },
    { sort: { createdAt: 1 }, returnDocument: 'after' }
  );
};

const finishOperation = async (operation, { cancelled = false, lastError = null } = {}) => {
  const counts = await BulkOperationItem.aggregate([
    { $match: { bulkOperation: operation._id } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
  const byStatus = Object.fromEntries(counts.map((entry) => [entry._id, entry.count]));
  const succeeded = byStatus.succeeded || 0;
  const failed = byStatus.failed || 0;
  const skipped = byStatus.skipped || 0;
  const now = new Date();
  let status = 'completed';
  if (cancelled) status = 'cancelled';
  else if (failed > 0 && succeeded > 0) status = 'partially_failed';
  else if (failed > 0) status = 'failed';
  else if (lastError) status = 'failed';

  await BulkOperation.updateOne(
    { _id: operation._id, status: 'running', leaseOwner: operation.leaseOwner },
    {
      $set: {
        status,
        leaseOwner: null,
        leaseExpiresAt: null,
        processedItems: succeeded + failed + skipped,
        succeededItems: succeeded,
        failedItems: failed,
        skippedItems: skipped,
        finishedAt: now,
        lastError: lastError || (failed > 0 ? `${failed} item(s) failed` : null),
      },
    }
  );
  const auditAction = {
    completed: 'bulk_operation.completed',
    partially_failed: 'bulk_operation.partially_failed',
    failed: 'bulk_operation.failed',
    cancelled: 'bulk_operation.cancelled',
  }[status];
  await auditService.recordAuditSafe({
    action: auditAction,
    resourceType: 'bulk_operation',
    resourceId: operation._id,
    metadata: {
      status,
      action: operation.action,
      requestedBy: idOf(operation.requestedBy),
      succeeded,
      failed,
      skipped,
    },
  });
  return { status, succeeded, failed, skipped, processed: succeeded + failed + skipped };
};

const skipPendingItems = (operationId, reason) =>
  BulkOperationItem.updateMany(
    { bulkOperation: operationId, status: 'pending' },
    { $set: { status: 'skipped', error: reason, finishedAt: new Date() } }
  );

const processOperation = async (operation) => {
  const action = actionRegistry.getAction(operation.action);
  if (!action) {
    await BulkOperationItem.updateMany(
      { bulkOperation: operation._id, status: 'pending' },
      { $set: { status: 'failed', error: 'Bulk action is no longer registered', finishedAt: new Date() } }
    );
    return finishOperation(operation, { lastError: 'Bulk action is no longer registered' });
  }

  const actor = await User.findById(operation.requestedBy)
    .select('_id role username email')
    .setOptions({ includeDeleted: true });
  let cancelled = false;

  for (;;) {
    assertLeaseWritable();
    const current = await BulkOperation.findById(operation._id).select('status cancelRequestedAt').lean();
    if (!current || current.status !== 'running' || current.cancelRequestedAt) {
      if (current && current.cancelRequestedAt) {
        await skipPendingItems(operation._id, 'Operation cancelled');
        cancelled = true;
      }
      break;
    }

    const item = await BulkOperationItem.findOneAndUpdate(
      { bulkOperation: operation._id, status: 'pending' },
      { $set: { status: 'running', startedAt: new Date(), error: null }, $inc: { attempts: 1 } },
      { sort: { createdAt: 1, _id: 1 }, returnDocument: 'after' }
    );
    if (!item) break;

    try {
      const result = await action.executeItem({
        item,
        operation,
        actor,
        requestId: operation.requestId,
      });
      await BulkOperationItem.updateOne(
        { _id: item._id, status: 'running' },
        { $set: { status: 'succeeded', result: result === undefined ? {} : result, finishedAt: new Date(), error: null } }
      );
    } catch (error) {
      await BulkOperationItem.updateOne(
        { _id: item._id, status: 'running' },
        {
          $set: {
            status: 'failed',
            error: String((error && error.message) || error || 'Unknown error').slice(0, 500),
            finishedAt: new Date(),
          },
        }
      );
    }
  }

  const latest = await BulkOperation.findById(operation._id).select('cancelRequestedAt').lean();
  if (latest && latest.cancelRequestedAt) {
    await skipPendingItems(operation._id, 'Operation cancelled');
    cancelled = true;
  }
  return finishOperation(operation, { cancelled });
};

const processQueued = async (limit = 25) => {
  const result = {
    started: 0,
    completed: 0,
    partially_failed: 0,
    failed: 0,
    cancelled: 0,
    reclaimed: 0,
    reclaimedItems: 0,
  };
  for (let index = 0; index < limit; index += 1) {
    assertLeaseWritable();
    const operation = await claimNextOperation();
    if (!operation) break;
    result.started += 1;
    if (operation.attempts > 1) {
      result.reclaimed += 1;
      const reset = await BulkOperationItem.updateMany(
        { bulkOperation: operation._id, status: 'running' },
        {
          $set: {
            status: 'pending',
            startedAt: null,
            error: 'Recovered after the previous worker lease expired',
          },
        }
      );
      result.reclaimedItems += reset.modifiedCount || 0;
    }
    await auditService.recordAuditSafe({
      action: 'bulk_operation.started',
      resourceType: 'bulk_operation',
      resourceId: operation._id,
      metadata: { action: operation.action, requestedBy: idOf(operation.requestedBy) },
    });
    try {
      const outcome = await processOperation(operation);
      result[outcome.status] += 1;
    } catch (error) {
      await BulkOperation.updateOne(
        { _id: operation._id, status: 'running', leaseOwner: operation.leaseOwner },
        {
          $set: {
            status: 'failed',
            finishedAt: new Date(),
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: String((error && error.message) || error || 'Unknown error').slice(0, 500),
          },
        }
      );
      result.failed += 1;
      await auditService.recordAuditSafe({
        action: 'bulk_operation.failed',
        resourceType: 'bulk_operation',
        resourceId: operation._id,
        metadata: { action: operation.action, error: String((error && error.message) || error).slice(0, 500) },
      });
    }
  }
  return result;
};

const retryFailedItems = async ({ operationId, actor, reason = null, requestId = null }) => {
  const operation = await BulkOperation.findById(operationId);
  if (!operation) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Bulk operation not found', true, '', 'BULK_OPERATION_NOT_FOUND');
  }
  const action = actionRegistry.requireAction(operation.action);
  await assertCanUseAction(actor, action);
  if (!['failed', 'partially_failed', 'cancelled'].includes(operation.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only failed, partially failed, or cancelled operations can be retried',
      true,
      '',
      'BULK_OPERATION_NOT_RETRYABLE'
    );
  }
  const failed = await BulkOperationItem.updateMany(
    { bulkOperation: operation._id, status: 'failed' },
    {
      $set: {
        status: 'pending',
        error: null,
        result: {},
        startedAt: null,
        finishedAt: null,
      },
    }
  );
  if (!failed.modifiedCount) {
    throw new ApiError(httpStatus.CONFLICT, 'Bulk operation has no failed items to retry', true, '', 'NO_FAILED_ITEMS');
  }
  operation.status = 'queued';
  operation.finishedAt = null;
  operation.lastError = null;
  operation.cancelRequestedAt = null;
  await operation.save();
  await auditService.recordAuditSafe({
    action: 'bulk_operation.item_retried',
    resourceType: 'bulk_operation',
    resourceId: operation._id,
    actor,
    requestId,
    reason,
    metadata: { action: operation.action, retriedItems: failed.modifiedCount },
  });
  return { operation, retriedItems: failed.modifiedCount };
};

const cancelOperation = async ({ operationId, actor, reason = null, requestId = null }) => {
  const operation = await BulkOperation.findById(operationId);
  if (!operation) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Bulk operation not found', true, '', 'BULK_OPERATION_NOT_FOUND');
  }
  const action = actionRegistry.requireAction(operation.action);
  await assertCanUseAction(actor, action);
  if (['completed', 'partially_failed', 'failed', 'cancelled', 'rejected', 'expired'].includes(operation.status)) {
    throw new ApiError(httpStatus.CONFLICT, 'Bulk operation has already finished', true, '', 'BULK_OPERATION_FINISHED');
  }
  const now = new Date();
  if (operation.status === 'running') {
    operation.cancelRequestedAt = now;
    await operation.save();
    await auditService.recordAuditSafe({
      action: 'bulk_operation.cancel_requested',
      resourceType: 'bulk_operation',
      resourceId: operation._id,
      actor,
      requestId,
      reason,
      metadata: { action: operation.action },
    });
    return operation;
  }
  if (operation.status === 'awaiting_approval' && operation.approval) {
    await approvalService.cancelApproval({
      approvalId: operation.approval,
      actor,
      reason: reason || 'Operation cancelled',
      operationStatus: 'cancelled',
    });
  }
  const afterApproval = await BulkOperation.findById(operation._id).select('status').lean();
  if (afterApproval && ['queued', 'awaiting_approval'].includes(afterApproval.status)) {
    await BulkOperation.updateOne(
      { _id: operation._id, status: { $in: ['queued', 'awaiting_approval'] } },
      {
        $set: {
          status: 'cancelled',
          cancelRequestedAt: now,
          finishedAt: now,
          lastError: reason,
        },
      }
    );
  }
  await skipPendingItems(operation._id, reason || 'Operation cancelled');
  await auditService.recordAuditSafe({
    action: 'bulk_operation.cancelled',
    resourceType: 'bulk_operation',
    resourceId: operation._id,
    actor,
    requestId,
    reason,
    metadata: { action: operation.action },
  });
  return BulkOperation.findById(operation._id);
};

module.exports = {
  createBulkOperation,
  getOperation,
  listActionCatalogue,
  listOperations,
  processQueued,
  retryFailedItems,
  cancelOperation,
};
