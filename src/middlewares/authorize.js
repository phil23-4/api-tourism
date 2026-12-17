const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const roleService = require('../services/role.service');

/**
 * Require granular permissions. Unlike the legacy `auth()` helper this
 * middleware never grants access merely because the target user id matches
 * the caller; ownership policies belong in the service that knows the record.
 *
 * @param {...string} requiredPermissions
 * @returns {import('express').RequestHandler}
 */
const authorize =
  (...requiredPermissions) =>
  async (req, res, next) => {
    if (!req.user) {
      return next(new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate', true, '', 'UNAUTHORIZED'));
    }
    if (!requiredPermissions.length) return next();

    try {
      const granted =
        (req.auth && req.auth.permissions && new Set(req.auth.permissions)) ||
        (await roleService.getUserPermissions(req.user));
      const allowed = requiredPermissions.every((permission) => granted.has(permission));
      if (req.auth) req.auth.permissions = [...granted];
      if (!allowed) {
        return next(new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED'));
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };

module.exports = authorize;
