const passport = require('passport');
const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const roleService = require('../services/role.service');
const securityPolicyService = require('../services/securityPolicy.service');
const sessionService = require('../services/session.service');
const auditService = require('../services/audit.service');
const { authenticatedApiLimiter } = require('./rateLimiter');
const { redactUrl } = require('../config/morgan');
const { Token } = require('../models');
const { tokenTypes } = require('../config/tokens');

const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;

const isMfaEnrollmentPath = (req) => {
  const path = (req.originalUrl || req.url || '').split('?')[0];
  return path.startsWith('/v1/auth/mfa/');
};

const verifyCallback = (req, resolve, reject, requiredRights) => async (err, user, info) => {
  if (err || info || !user) {
    return reject(new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate'));
  }
  req.user = user;
  req.auth = { sessionId: user.$locals && user.$locals.sessionId ? user.$locals.sessionId : null };

  try {
    const policy = await securityPolicyService.getPolicy();
    req.securityPolicy = policy;
    const { sessionId } = req.auth;
    if (sessionId) {
      const { sessionLastUsedAt: lastUsedAt, sessionCreatedAt: createdAt } = user.$locals;
      if (sessionService.isIdleExpired({ lastUsedAt, createdAt }, policy.session.idleTimeoutMinutes)) {
        await Token.deleteOne({ _id: sessionId, user: user._id, type: tokenTypes.REFRESH });
        return reject(
          new ApiError(httpStatus.UNAUTHORIZED, 'Session expired due to inactivity', true, '', 'SESSION_IDLE_TIMEOUT')
        );
      }
      const lastActivity = new Date(lastUsedAt || createdAt || 0).getTime();
      if (!lastActivity || Date.now() - lastActivity > SESSION_TOUCH_INTERVAL_MS) {
        await Token.updateOne(
          { _id: sessionId, user: user._id, type: tokenTypes.REFRESH },
          { $set: { lastUsedAt: new Date() } }
        ).catch(() => {});
      }
    }

    if (!securityPolicyService.isIpAllowedByPolicy(policy, user.role, req.ip)) {
      await auditService.recordAuditSafe({
        action: 'security.ip_access_denied',
        resourceType: 'user',
        resourceId: user._id,
        actor: user,
        requestId: req.id,
        metadata: { ip: req.ip || null, path: redactUrl(req.originalUrl || req.url || '') },
      });
      return reject(
        new ApiError(httpStatus.FORBIDDEN, 'Admin access is not allowed from this IP address', true, '', 'ADMIN_IP_DENIED')
      );
    }

    if (
      policy.mfa.requiredRoles.includes(user.role) &&
      !isMfaEnrollmentPath(req) &&
      !(await securityPolicyService.isMfaEnrolled(user._id))
    ) {
      return reject(
        new ApiError(
          httpStatus.FORBIDDEN,
          'MFA enrollment is required for this account',
          true,
          '',
          'MFA_ENROLLMENT_REQUIRED'
        )
      );
    }

    if (requiredRights.length) {
      const userRights = await roleService.getUserPermissions(user);
      req.auth.permissions = [...userRights];
      const hasRequiredRights = requiredRights.every((requiredRight) => userRights.has(requiredRight));
      if (!hasRequiredRights && req.params.userId !== user.id) {
        return reject(new ApiError(httpStatus.FORBIDDEN, 'Forbidden'));
      }
    }
  } catch (error) {
    return reject(error);
  }

  resolve();
};

const auth =
  (...requiredRights) =>
  async (req, res, next) => {
    return new Promise((resolve, reject) => {
      passport.authenticate('jwt', { session: false }, verifyCallback(req, resolve, reject, requiredRights))(req, res, next);
    })
      .then(() => authenticatedApiLimiter(req, res, next))
      .catch((err) => next(err));
  };

module.exports = auth;
