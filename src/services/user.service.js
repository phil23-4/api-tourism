const httpStatus = require('http-status');
const { User, Token } = require('../models');
const ApiError = require('../utils/ApiError');
const { tokenTypes } = require('../config/tokens');
const roleService = require('./role.service');
const roleManagerGuard = require('./roleManagerGuard.service');

/**
 * Create a user
 * @param {Object} userBody
 * @param {Object} [actor]
 * @returns {Promise<User>}
 */
const createUser = async (userBody, actor = null) => {
  if (await User.isEmailTaken(userBody.email)) {
    throw new ApiError(httpStatus.CONFLICT, 'Email already taken', true, '', 'EMAIL_TAKEN');
  }
  const targetRole = userBody.role || 'user';
  if (!(await roleService.roleExists(targetRole))) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Role not found', true, '', 'ROLE_NOT_FOUND');
  }
  if (actor) {
    await roleService.assertActorCanGrant(actor, [...(await roleService.getGrantedPermissions(targetRole))]);
  }
  return User.create(userBody);
};

/**
 * Query for users
 * @param {Object} filter - Mongo filter
 * @param {Object} options - Query options
 * @param {string} [options.sortBy] - Sort option in the format: sortField:(desc|asc)
 * @param {number} [options.limit] - Maximum number of results per page (default = 10)
 * @param {number} [options.page] - Current page (default = 1)
 * @returns {Promise<QueryResult>}
 */
const queryUsers = async (filter, options) => {
  const users = await User.paginate(filter, options);
  return users;
};

/**
 * Get user by id
 * @param {ObjectId} id
 * @returns {Promise<User>}
 */
const getUserById = async (userId) => {
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }
  return user;
};

/**
 * Get user by email
 * @param {string} email
 * @returns {Promise<User>}
 */
const getUserByEmail = async (email) => {
  return User.findOne({ email });
};

/**
 * Get a user by email, including deactivated and soft-deleted accounts.
 * Used by flows that must behave the same whether or not an address is registered.
 * @param {string} email
 * @returns {Promise<User|null>}
 */
const getUserByEmailIncludingDeleted = async (email) => {
  return User.findOne({ email }).select('+active').setOptions({ includeDeleted: true });
};

/**
 * Check whether a username is already taken
 * @param {string} username
 * @returns {Promise<boolean>}
 */
const isUsernameTaken = async (username) => {
  return Boolean(await User.findOne({ username }).select('_id').setOptions({ includeDeleted: true }));
};

/** Deactivate an account under the same last-role-manager guard as role changes. */
const deactivateUser = async (userId) =>
  roleManagerGuard.withGuard(async () => {
    await roleManagerGuard.assertCanRemoveRoleManager(userId);
    const user = await User.findById(userId).select('+active');
    if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
    user.active = false;
    await user.save();
    return user;
  });

/**
 * Update user by id
 * @param {ObjectId} userId
 * @param {Object} updateBody
 * @returns {Promise<User>}
 */
const updateUserById = async (userId, updateBody) => {
  if (updateBody && updateBody.active === false) {
    return deactivateUser(userId);
  }
  const user = await getUserById(userId);
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }
  const updates = { ...updateBody };
  // Role changes go through the dedicated admin role endpoint so the
  // last-admin guard and audit record always run.
  delete updates.role;
  const storedEmail = String(user.email || '')
    .trim()
    .toLowerCase();
  if (updates.email !== undefined) {
    const requestedEmail = String(updates.email || '')
      .trim()
      .toLowerCase();
    if (requestedEmail !== storedEmail) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        'Email changes require the verified email-change flow',
        true,
        '',
        'EMAIL_CHANGE_REQUIRES_VERIFICATION'
      );
    }
    delete updates.email;
  }

  Object.assign(user, updates);
  await user.save();
  return user;
};

/**
 * Change a user's role. The last active admin cannot be demoted, and the
 * target's refresh-token sessions are revoked so they re-authenticate under
 * the new role.
 * @param {ObjectId} userId
 * @param {string} role
 * @returns {Promise<Object>}
 */
const updateUserRole = async (userId, role, actor = null) =>
  roleManagerGuard.withGuard(async () => {
    const user = await getUserById(userId);
    const previousRole = user.role;
    if (!(await roleService.roleExists(role))) {
      throw new ApiError(httpStatus.BAD_REQUEST, 'Role not found', true, '', 'ROLE_NOT_FOUND');
    }
    if (previousRole === role) {
      return { user, previousRole, changed: false, sessionsRevoked: 0 };
    }
    const targetPermissions = [...(await roleService.getGrantedPermissions(role))];
    if (actor) {
      await roleService.assertActorCanGrant(actor, targetPermissions);
      const previousPermissions = await roleService.getGrantedPermissions(previousRole);
      await roleService.assertActorCanManage(actor, [...previousPermissions]);
    }
    if (
      roleService.roleCanManageRoles([...(await roleService.getGrantedPermissions(previousRole))]) &&
      !roleService.roleCanManageRoles(targetPermissions)
    ) {
      await roleManagerGuard.assertCanRemoveRoleManager(user._id);
    }
    const effectiveBefore = await roleService.getEffectivePermissions({ _id: user._id, role: previousRole });
    user.role = role;
    await user.save();
    const effectiveAfter = await roleService.getEffectivePermissions(user);
    const result = await Token.deleteMany({ user: user._id, type: tokenTypes.REFRESH });
    return {
      user,
      previousRole,
      changed: true,
      sessionsRevoked: result.deletedCount || 0,
      effectiveBefore,
      effectiveAfter,
    };
  });

module.exports = {
  createUser,
  queryUsers,
  getUserById,
  getUserByEmail,
  getUserByEmailIncludingDeleted,
  isUsernameTaken,
  updateUserById,
  updateUserRole,
  deactivateUser,
};
