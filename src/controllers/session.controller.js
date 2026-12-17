const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { sessionService, auditService } = require('../services');

const getSessions = catchAsync(async (req, res) => {
  const sessions = await sessionService.listSessions(req.user.id, req.auth && req.auth.sessionId);
  res.status(httpStatus.OK).json({ status: 'success', sessions });
});

const revokeSession = catchAsync(async (req, res) => {
  const session = await sessionService.revokeSession(req.user.id, req.params.sessionId);
  await auditService.recordAuditSafe({
    action: 'auth.session_revoked',
    resourceType: 'session',
    resourceId: session._id,
    actor: req.user,
    requestId: req.id,
    metadata: { userId: req.user.id },
  });
  res.status(httpStatus.NO_CONTENT).send();
});

const revokeAllSessions = catchAsync(async (req, res) => {
  const keepCurrent = req.query.keepCurrent !== false && req.query.keepCurrent !== 'false';
  const currentSessionId = keepCurrent && req.auth ? req.auth.sessionId : null;
  const revoked = await sessionService.revokeAllSessions(req.user.id, { exceptSessionId: currentSessionId });
  await auditService.recordAuditSafe({
    action: 'auth.sessions_revoked',
    resourceType: 'user',
    resourceId: req.user._id,
    actor: req.user,
    requestId: req.id,
    metadata: { revoked, keepCurrent: Boolean(currentSessionId) },
  });
  res.status(httpStatus.OK).json({ status: 'success', revoked });
});

module.exports = { getSessions, revokeSession, revokeAllSessions };
