const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { privacyService, consentService } = require('../services');

const listConsents = catchAsync(async (req, res) => {
  const result = await consentService.listConsents(req.user.id);
  res.status(httpStatus.OK).json({
    status: 'success',
    policyVersion: result.policyVersion,
    consents: result.consents,
  });
});

const setConsent = catchAsync(async (req, res) => {
  const consent = await consentService.setConsent({
    userId: req.user.id,
    purpose: req.params.purpose,
    granted: req.body.granted,
    source: 'account_settings',
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', consent });
});

const createAccessRequest = catchAsync(async (req, res) => {
  const { request, data } = await privacyService.createAccessRequest({
    actor: req.user,
    reason: req.body.reason,
    requestId: req.id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.set('Pragma', 'no-cache');
  res.set('Content-Disposition', `attachment; filename="privacy-access-${request._id}.json"`);
  res.status(httpStatus.CREATED).json({ status: 'success', request, data });
});

const createErasureRequest = catchAsync(async (req, res) => {
  const request = await privacyService.createErasureRequest({
    actor: req.user,
    currentPassword: req.body.currentPassword,
    mfaCode: req.body.mfaCode,
    reason: req.body.reason,
    requestId: req.id,
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', request });
});

const listRequests = catchAsync(async (req, res) => {
  const requests = await privacyService.listMyRequests({
    userId: req.user.id,
    status: req.query.status,
    type: req.query.type,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', requests });
});

const getRequest = catchAsync(async (req, res) => {
  const request = await privacyService.getMyRequest({
    userId: req.user.id,
    requestId: req.params.requestId,
  });
  res.status(httpStatus.OK).json({ status: 'success', request });
});

const cancelRequest = catchAsync(async (req, res) => {
  const request = await privacyService.cancelMyRequest({
    userId: req.user.id,
    requestId: req.params.requestId,
    actor: req.user,
    correlationRequestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', request });
});

const adminListRequests = catchAsync(async (req, res) => {
  const requests = await privacyService.listAllRequests({
    status: req.query.status,
    type: req.query.type,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', requests });
});

const adminGetRequest = catchAsync(async (req, res) => {
  const request = await privacyService.getRequestForAdmin(req.params.requestId);
  res.status(httpStatus.OK).json({ status: 'success', request });
});

const adminDecideRequest = catchAsync(async (req, res) => {
  const request = await privacyService.decideRequest({
    requestId: req.params.requestId,
    decision: req.body.decision,
    note: req.body.note,
    actor: req.user,
    correlationRequestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', request });
});

module.exports = {
  listConsents,
  setConsent,
  createAccessRequest,
  createErasureRequest,
  listRequests,
  getRequest,
  cancelRequest,
  adminListRequests,
  adminGetRequest,
  adminDecideRequest,
};
