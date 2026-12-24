const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { emailChangeService, auditService, userService } = require('../services');

const request = catchAsync(async (req, res) => {
  const result = await emailChangeService.requestSelfServiceEmailChange({
    user: req.user,
    newEmail: req.body.newEmail,
    currentPassword: req.body.currentPassword,
    mfaCode: req.body.mfaCode,
    sessionId: req.auth && req.auth.sessionId,
  });
  await auditService.recordAuditSafe({
    action: 'auth.email_change_requested',
    resourceType: 'user',
    resourceId: req.user._id,
    actor: req.user,
    requestId: req.id,
    metadata: {
      pendingEmail: result.pendingEmail,
      reauthenticatedBy: result.reauthenticatedBy,
      adminInitiated: false,
    },
  });
  res.status(httpStatus.ACCEPTED).json({
    status: 'success',
    pendingEmail: result.pendingEmail,
    requestedAt: result.requestedAt,
    expiresAt: result.expiresAt,
  });
});

const adminRequest = catchAsync(async (req, res) => {
  const target = await userService.getUserById(req.params.userId);
  const result = await emailChangeService.requestAdminEmailChange({
    targetUser: target,
    actor: req.user,
    newEmail: req.body.newEmail,
    currentPassword: req.body.currentPassword,
    mfaCode: req.body.mfaCode,
    sessionId: req.auth && req.auth.sessionId,
  });
  await auditService.recordAuditSafe({
    action: 'auth.email_change_requested',
    resourceType: 'user',
    resourceId: target._id,
    actor: req.user,
    requestId: req.id,
    metadata: {
      pendingEmail: result.pendingEmail,
      reauthenticatedBy: result.reauthenticatedBy,
      adminInitiated: true,
      targetUserId: String(target._id),
    },
  });
  res.status(httpStatus.ACCEPTED).json({
    status: 'success',
    pendingEmail: result.pendingEmail,
    requestedAt: result.requestedAt,
    expiresAt: result.expiresAt,
  });
});

const status = catchAsync(async (req, res) => {
  res.status(httpStatus.OK).json({ status: 'success', ...emailChangeService.getPendingEmailChange(req.user) });
});

const cancel = catchAsync(async (req, res) => {
  const result = await emailChangeService.cancelEmailChange({ user: req.user });
  if (result.cleared || result.tokensRevoked) {
    await auditService.recordAuditSafe({
      action: 'auth.email_change_cancelled',
      resourceType: 'user',
      resourceId: req.user._id,
      actor: req.user,
      requestId: req.id,
      metadata: { pendingEmail: result.pendingEmail, tokensRevoked: result.tokensRevoked },
    });
  }
  res.status(httpStatus.NO_CONTENT).send();
});

const confirm = catchAsync(async (req, res) => {
  const token = req.body.token || req.query.token;
  if (!token) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'An email change token is required');
  }
  const result = await emailChangeService.confirmEmailChange(token);
  await auditService.recordAuditSafe({
    action: 'auth.email_change_completed',
    resourceType: 'user',
    resourceId: result.user._id,
    actor: result.user,
    requestId: req.id,
    metadata: {
      fromEmail: result.previousEmail,
      toEmail: result.user.email,
      sessionsRevoked: result.sessionsRevoked,
    },
  });
  res.status(httpStatus.OK).json({
    status: 'success',
    user: result.user,
    sessionsRevoked: result.sessionsRevoked,
  });
});

module.exports = { request, adminRequest, status, cancel, confirm };
