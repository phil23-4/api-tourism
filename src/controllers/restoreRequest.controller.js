const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const config = require('../config/config');
const ApiError = require('../utils/ApiError');
const { RestoreRequest } = require('../models');
const { softDeleteService } = require('../services');

const restoreStatus = (value) => {
  switch (value) {
    case 'pending':
      return 'pending';
    case 'approved':
      return 'approved';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    default:
      return undefined;
  }
};

const restoreResourceType = (value) => {
  switch (value) {
    case 'user':
      return 'user';
    case 'profile':
      return 'profile';
    case 'attraction':
      return 'attraction';
    case 'tour':
      return 'tour';
    case 'destination':
      return 'destination';
    case 'review':
      return 'review';
    default:
      return undefined;
  }
};

const create = catchAsync(async (req, res) => {
  const request = await softDeleteService.requestRestore({
    type: req.body.resourceType,
    id: req.body.resourceId,
    actor: req.user,
    reason: req.body.reason,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', request });
});

const list = catchAsync(async (req, res) => {
  const filter = {};
  const status = restoreStatus(req.query.status);
  if (status) filter.status = status;
  const resourceType = restoreResourceType(req.query.resourceType);
  if (resourceType) filter.resourceType = resourceType;

  const requests = await RestoreRequest.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(100)
    .populate('requestedBy', 'username');
  res.status(httpStatus.OK).json({ status: 'success', requests });
});

const decide = catchAsync(async (req, res) => {
  const request = await softDeleteService.decideRestore({
    requestId: req.params.requestId,
    action: req.body.status,
    actor: req.user,
    decisionReason: req.body.decisionReason,
    traceId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', request });
});

const listMine = catchAsync(async (req, res) => {
  const requests = await softDeleteService.listMyRestoreRequests({
    userId: req.user.id,
    status: req.query.status,
  });
  res.status(httpStatus.OK).json({ status: 'success', requests });
});

const cancel = catchAsync(async (req, res) => {
  const request = await softDeleteService.cancelRestore({
    requestId: req.params.requestId,
    actor: req.user,
    traceId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', request });
});

const listDeleted = catchAsync(async (req, res) => {
  const resources = await softDeleteService.listDeleted({
    type: req.query.resourceType,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', resources });
});

const getDeleted = catchAsync(async (req, res) => {
  const resource = await softDeleteService.getDeletedResource(req.params.resourceType, req.params.id);
  if (!resource) throw new ApiError(httpStatus.NOT_FOUND, 'Deleted resource not found');
  const object = resource.toObject();
  delete object.password;
  res.status(httpStatus.OK).json({ status: 'success', resource: object });
});

const purge = catchAsync(async (req, res) => {
  const result = await softDeleteService.purgeResource({
    type: req.params.resourceType,
    id: req.params.id,
    actor: req.user,
    requestId: req.id,
    retentionDays: config.softDelete.retentionDays,
  });
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { create, list, listMine, cancel, decide, listDeleted, getDeleted, purge };
