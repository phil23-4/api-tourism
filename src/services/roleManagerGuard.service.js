/* eslint-disable no-await-in-loop, no-restricted-syntax */
const httpStatus = require('http-status');
const { User } = require('../models');
const ApiError = require('../utils/ApiError');
const { acquireLock, releaseLock } = require('../utils/jobLock');

const LOCK_KEY = 'auth:last-role-manager';
const LOCK_TTL_MS = 60 * 1000;
const WAIT_MS = 5 * 1000;
const RETRY_MS = 20;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Serialize a role-manager-changing operation across API processes. The shared
 * job-lock document is the atomic guard for role changes, deactivation, soft
 * deletion and manager-removing custom-role edits. Callers must re-read their
 * target state after acquiring the guard.
 */
const withGuard = async (operation) => {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const lock = await acquireLock(LOCK_KEY, LOCK_TTL_MS);
    if (lock) {
      try {
        return await operation();
      } finally {
        await releaseLock(lock);
      }
    }
    if (Date.now() >= deadline) {
      throw new ApiError(
        httpStatus.SERVICE_UNAVAILABLE,
        'Role management is busy; retry the request',
        true,
        '',
        'ROLE_MANAGER_BUSY'
      );
    }
    await sleep(RETRY_MS);
  }
};

/**
 * Assert that one active role manager remains after removing the target's
 * manager-capable role (including deactivation/deletion). Must be called while
 * holding the guard lock.
 */
const assertCanRemoveRoleManager = async (userId) => {
  // Required lazily to avoid a module cycle with role.service.
  // eslint-disable-next-line global-require
  const roleService = require('./role.service');
  const user = await User.findById(userId).select('_id role').lean();
  if (!user) return;
  const permissions = [...(await roleService.getGrantedPermissions(user.role))];
  if (!roleService.roleCanManageRoles(permissions)) return;
  const managerKeys = await roleService.getManagerRoleKeys();
  const otherManagers = await User.countDocuments({
    _id: { $ne: user._id },
    role: { $in: managerKeys },
    active: { $ne: false },
    deletedAt: null,
  });
  if (!otherManagers) {
    throw new ApiError(httpStatus.CONFLICT, 'Cannot remove the last role manager account', true, '', 'LAST_ADMIN');
  }
};

module.exports = { withGuard, assertCanRemoveRoleManager, LOCK_KEY };
