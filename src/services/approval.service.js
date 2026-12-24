const httpStatus = require('http-status');
const config = require('../config/config');
const { ApprovalRequest, BulkOperation, BulkOperationItem } = require('../models');
const ApiError = require('../utils/ApiError');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
const { hashCanonical } = require('../utils/canonical');
const auditService = require('./audit.service');
const roleService = require('./role.service');
const actionRegistry = require('./operations/actionRegistry');

const idOf = (value) => {
  if (!value) return null;
  return String(value._id || value.id || value);
};

const assertPending = (approval) => {
  if (approval.status !== 'pending') {
    throw new ApiError(httpStatus.CONFLICT, `Approval request is ${approval.status}`, true, '', 'APPROVAL_NOT_PENDING');
  }
};

const getOperationAction = async (approval) => {
  if (!approval.operation) return null;
  const operation = await BulkOperation.findById(approval.operation).select('action status').lean();
  if (!operation) return null;
  const action = actionRegistry.getAction(operation.action);
  if (!action) {
    throw new ApiError(httpStatus.CONFLICT, 'The operation action is no longer registered', true, '', 'UNKNOWN_BULK_ACTION');
  }
  return action;
};

const assertApproverAuthorized = async (approval, actor) => {
  if (!actor || idOf(actor) === idOf(approval.requestedBy)) {
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'The request must be approved by a different user',
      true,
      '',
      'FOUR_EYES_REQUIRED'
    );
  }
  const action = await getOperationAction(approval);
  if (action && action.permission) {
    const allowed = await roleService.userHasPermissions(actor, [action.permission]);
    if (!allowed) {
      throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
    }
  }
};

/**
 * Record an approval request. Callers are trusted services; HTTP callers can
 * only create requests indirectly through an allowlisted bulk action.
 */
const createApproval = async ({
  action,
  resourceType,
  resourceIds = [],
  operation = null,
  payload = {},
  requestedBy,
  reason = null,
  requiredApprovals = 1,
  ttlHours = config.approvals.defaultTtlHours,
  metadata = {},
}) => {
  const payloadHash = hashCanonical({ action, resourceType, resourceIds, payload });
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
  const approval = await ApprovalRequest.create({
    action,
    resourceType,
    resourceIds: resourceIds.map(String),
    operation,
    payload,
    payloadHash,
    requestedBy: idOf(requestedBy),
    reason,
    requiredApprovals,
    expiresAt,
    metadata,
  });

  await auditService.recordAuditSafe({
    action: 'approval.requested',
    resourceType: 'approval_request',
    resourceId: approval._id,
    actor: requestedBy,
    reason,
    metadata: { action, operation: operation ? String(operation) : null, requiredApprovals, expiresAt },
  });
  return approval;
};

const getApproval = async (approvalId) => {
  const approval = await ApprovalRequest.findById(approvalId)
    .populate('requestedBy', 'username email role')
    .populate('decidedBy', 'username email role');
  if (!approval) throw new ApiError(httpStatus.NOT_FOUND, 'Approval request not found', true, '', 'APPROVAL_NOT_FOUND');
  return approval;
};

const listApprovals = async ({ status, action, operation, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (action) filter.action = action;
  if (operation) filter.operation = operation;
  const [results, totalResults] = await Promise.all([
    ApprovalRequest.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('requestedBy', 'username email role')
      .populate('decidedBy', 'username email role'),
    ApprovalRequest.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const expireOne = async (approval, now = new Date()) => {
  const expired = await ApprovalRequest.findOneAndUpdate(
    { _id: approval._id, status: 'pending', expiresAt: { $lte: now } },
    { $set: { status: 'expired', decidedAt: now, decisionReason: 'Approval request expired' } },
    { returnDocument: 'after' }
  );
  if (!expired) return null;
  if (expired.operation) {
    const skipped = await BulkOperationItem.updateMany(
      { bulkOperation: expired.operation, status: 'pending' },
      { $set: { status: 'skipped', error: 'Approval request expired', finishedAt: now } }
    );
    await BulkOperation.updateOne(
      { _id: expired.operation, status: 'awaiting_approval' },
      {
        $set: {
          status: 'expired',
          finishedAt: now,
          lastError: 'Approval request expired',
          skippedItems: skipped.modifiedCount || 0,
          processedItems: skipped.modifiedCount || 0,
        },
      }
    );
  }
  await auditService.recordAuditSafe({
    action: 'approval.expired',
    resourceType: 'approval_request',
    resourceId: expired._id,
    metadata: { action: expired.action, operation: expired.operation ? String(expired.operation) : null },
  });
  return expired;
};

const expirePending = async ({ now = new Date(), limit = 100 } = {}) => {
  const due = await ApprovalRequest.find({ status: 'pending', expiresAt: { $lte: now } })
    .sort({ expiresAt: 1 })
    .limit(limit)
    .select('_id');
  let count = 0;
  await due.reduce(async (promise, approval) => {
    await promise;
    assertLeaseWritable();
    if (await expireOne(approval, now)) count += 1;
  }, Promise.resolve());
  return count;
};

const queueOperation = async (approval, actor, now) => {
  if (!approval.operation) return;
  await BulkOperation.updateOne(
    { _id: approval.operation, status: 'awaiting_approval' },
    {
      $set: {
        status: 'queued',
        approvedBy: idOf(actor),
        approvedAt: now,
        approval: approval._id,
      },
    }
  );
};

const rejectOperation = async (approval, reason, now) => {
  if (!approval.operation) return;
  const skipped = await BulkOperationItem.updateMany(
    { bulkOperation: approval.operation, status: 'pending' },
    {
      $set: {
        status: 'skipped',
        error: reason || 'Approval request rejected',
        finishedAt: now,
      },
    }
  );
  await BulkOperation.updateOne(
    { _id: approval.operation, status: 'awaiting_approval' },
    {
      $set: {
        status: 'rejected',
        finishedAt: now,
        lastError: reason || 'Approval request rejected',
        skippedItems: skipped.modifiedCount || 0,
        processedItems: skipped.modifiedCount || 0,
      },
    }
  );
};

const decideApproval = async ({ approvalId, actor, decision, reason = null }) => {
  if (!['approve', 'reject'].includes(decision)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Decision must be approve or reject', true, '', 'INVALID_APPROVAL_DECISION');
  }
  const now = new Date();
  let approval = await ApprovalRequest.findById(approvalId);
  if (!approval) throw new ApiError(httpStatus.NOT_FOUND, 'Approval request not found', true, '', 'APPROVAL_NOT_FOUND');
  assertPending(approval);
  if (approval.expiresAt <= now) {
    await expireOne(approval, now);
    throw new ApiError(httpStatus.CONFLICT, 'Approval request has expired', true, '', 'APPROVAL_EXPIRED');
  }
  await assertApproverAuthorized(approval, actor);

  if (decision === 'reject') {
    const rejected = await ApprovalRequest.findOneAndUpdate(
      { _id: approval._id, status: 'pending', expiresAt: { $gt: now } },
      {
        $set: {
          status: 'rejected',
          decisionReason: reason,
          decidedAt: now,
          decidedBy: idOf(actor),
        },
      },
      { returnDocument: 'after' }
    );
    if (!rejected) {
      throw new ApiError(httpStatus.CONFLICT, 'Approval request changed concurrently', true, '', 'APPROVAL_CONFLICT');
    }
    await rejectOperation(rejected, reason, now);
    await auditService.recordAuditSafe({
      action: 'approval.rejected',
      resourceType: 'approval_request',
      resourceId: rejected._id,
      actor,
      reason,
      metadata: { action: rejected.action, operation: rejected.operation ? String(rejected.operation) : null },
    });
    return rejected;
  }

  const voted = await ApprovalRequest.findOneAndUpdate(
    {
      _id: approval._id,
      status: 'pending',
      expiresAt: { $gt: now },
      requestedBy: { $ne: idOf(actor) },
      'approvals.user': { $ne: idOf(actor) },
    },
    { $push: { approvals: { user: idOf(actor), at: now } } },
    { returnDocument: 'after' }
  );
  if (!voted) {
    approval = await ApprovalRequest.findById(approval._id);
    if (approval && approval.status === 'pending' && approval.expiresAt <= now) {
      await expireOne(approval, now);
      throw new ApiError(httpStatus.CONFLICT, 'Approval request has expired', true, '', 'APPROVAL_EXPIRED');
    }
    if (approval && approval.approvals.some((entry) => idOf(entry.user) === idOf(actor))) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'You have already approved this request',
        true,
        '',
        'APPROVAL_ALREADY_RECORDED'
      );
    }
    throw new ApiError(httpStatus.CONFLICT, 'Approval request is no longer pending', true, '', 'APPROVAL_NOT_PENDING');
  }

  if (voted.approvals.length < voted.requiredApprovals) {
    await auditService.recordAuditSafe({
      action: 'approval.vote_recorded',
      resourceType: 'approval_request',
      resourceId: voted._id,
      actor,
      metadata: {
        action: voted.action,
        approvals: voted.approvals.length,
        requiredApprovals: voted.requiredApprovals,
      },
    });
    return voted;
  }

  const approved = await ApprovalRequest.findOneAndUpdate(
    { _id: voted._id, status: 'pending' },
    {
      $set: {
        status: 'approved',
        decidedAt: now,
        decidedBy: idOf(actor),
        decisionReason: reason,
      },
    },
    { returnDocument: 'after' }
  );
  if (!approved) {
    return ApprovalRequest.findById(voted._id);
  }
  await queueOperation(approved, actor, now);
  await auditService.recordAuditSafe({
    action: 'approval.approved',
    resourceType: 'approval_request',
    resourceId: approved._id,
    actor,
    reason,
    metadata: {
      action: approved.action,
      operation: approved.operation ? String(approved.operation) : null,
      approvals: approved.approvals.length,
    },
  });
  return approved;
};

const cancelApproval = async ({ approvalId, actor = null, reason = null, operationStatus = null }) => {
  const now = new Date();
  const cancelled = await ApprovalRequest.findOneAndUpdate(
    { _id: approvalId, status: 'pending' },
    {
      $set: {
        status: 'cancelled',
        decisionReason: reason,
        decidedAt: now,
        decidedBy: actor ? idOf(actor) : null,
      },
    },
    { returnDocument: 'after' }
  );
  if (!cancelled) return null;
  if (cancelled.operation && operationStatus) {
    await BulkOperation.updateOne(
      { _id: cancelled.operation, status: 'awaiting_approval' },
      { $set: { status: operationStatus, finishedAt: now, lastError: reason } }
    );
  }
  await auditService.recordAuditSafe({
    action: 'approval.cancelled',
    resourceType: 'approval_request',
    resourceId: cancelled._id,
    actor,
    reason,
    metadata: { action: cancelled.action, operation: cancelled.operation ? String(cancelled.operation) : null },
  });
  return cancelled;
};

module.exports = {
  createApproval,
  getApproval,
  listApprovals,
  decideApproval,
  cancelApproval,
  expirePending,
  expireOne,
};
