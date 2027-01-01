const httpStatus = require('http-status');
const pick = require('../utils/pick');
const ApiError = require('../utils/ApiError');
const catchAsync = require('../utils/catchAsync');
const { User, Profile, Review } = require('../models');
const {
  userService,
  factoryService,
  softDeleteService,
  sessionService,
  tokenService,
  auditService,
  roleService,
  authEmailService,
} = require('../services');

// `auth()` lets a caller through when req.params.userId is their own id, so
// admin-only per-user actions must re-check the role explicitly.
const assertAdmin = (req) => {
  if (!req.user || req.user.role !== 'admin') {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden');
  }
};

/**
 * Creates a new user.
 *
 * @param {Object} req - The request object.
 * @param {Object} req.body - The body of the request containing user data.
 * @param {Object} res - The response object.
 * @returns {Promise<void>} - A promise that resolves when the user is created and the response is sent.
 */
const createUser = catchAsync(async (req, res) => {
  const user = await userService.createUser(req.body, req.user);
  await auditService.recordAuditSafe({
    action: 'user.created',
    resourceType: 'user',
    resourceId: user._id,
    actor: req.user,
    requestId: req.id,
    metadata: { role: user.role },
  });
  res.status(httpStatus.CREATED).json({ status: 'success', user });
});

/**
 * Get users based on query parameters.
 *
 * @param {Object} req - Express request object
 * @param {Object} req.query - Query parameters
 * @param {string} [req.query.username] - Username to filter users
 * @param {string} [req.query.role] - Role to filter users
 * @param {string} [req.query.sortBy] - Sorting criteria
 * @param {number} [req.query.limit] - Maximum number of users to return
 * @param {number} [req.query.page] - Page number for pagination
 * @param {Object} res - Express response object
 * @returns {Promise<void>} - Returns a promise that resolves to void
 */
const getUsers = catchAsync(async (req, res) => {
  const filter = pick(req.query, ['username', 'role']);
  const options = pick(req.query, ['sortBy', 'limit', 'page', 'cursor', 'pagination']);
  const users = await userService.queryUsers(filter, options);
  res.status(httpStatus.OK).json({ status: 'success', users });
});

/**
 * Get user by ID
 * @param {Object} req - Express request object
 * @param {Object} req.user - User object attached to the request
 * @param {string} req.user.id - ID of the user to retrieve
 * @param {Object} res - Express response object
 * @returns {Promise<void>}
 * @throws {ApiError} - If user is not found
 */
const getUser = catchAsync(async (req, res) => {
  const userId = req.params.userId || req.user.id;
  if (req.user.role !== 'admin' && userId.toString() !== req.user.id.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden');
  }
  const user = await factoryService.getDocById(User, userId, { path: 'profile' });
  res.status(httpStatus.OK).json({ status: 'success', user });
});

/**
 * Get reviews based on query parameters.
 * If no user is specified in the query, the logged-in user's ID is used.
 * Filters reviews based on rating, user, attraction, and tour.
 * Supports sorting, pagination, and limiting the number of results.
 * Throws an error if no reviews are found.
 *
 * @param {Object} req - Express request object
 * @param {Object} req.query - Query parameters
 * @param {string} [req.query.user] - User ID to filter reviews
 * @param {string} [req.query.rating] - Rating to filter reviews
 * @param {string} [req.query.attraction] - Attraction ID to filter reviews
 * @param {string} [req.query.tour] - Tour ID to filter reviews
 * @param {string} [req.query.sortBy] - Sorting criteria
 * @param {number} [req.query.limit] - Limit the number of results
 * @param {number} [req.query.page] - Page number for pagination
 * @param {Object} res - Express response object
 * @returns {Promise<void>} - Returns a promise that resolves to void
 * @throws {ApiError} - Throws an error if no reviews are found
 */
const getReviews = catchAsync(async (req, res) => {
  if (!req.query.user) req.query.user = req.user.id;
  const filter = pick(req.query, ['rating', 'user', 'attraction', 'tour']);
  const options = pick(req.query, ['sortBy', 'limit', 'page', 'cursor', 'pagination']);
  const review = await factoryService.queryAll(Review, filter, options);
  res.status(httpStatus.OK).json({ status: 'success', review });
});

/**
 * Describe the caller's effective granular permissions and legacy route
 * rights using the same resolver as authorization.
 */
const getMyPermissions = catchAsync(async (req, res) => {
  const effective = await roleService.getEffectivePermissions(req.user);
  res.set('Cache-Control', 'no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...effective });
});

/**
 * Update user details.
 *
 * This function handles the updating of user details except for the password.
 * If an attempt is made to update the password, an error is thrown.
 *
 * @param {Object} req - Express request object
 * @param {Object} req.body - The request body containing user details to update
 * @param {string} req.body.password - The password field which should not be updated
 * @param {Object} req.params - The request parameters
 * @param {string} req.params.userId - The ID of the user to update
 * @param {Object} res - Express response object
 *
 * @throws {ApiError} If the request body contains a password field
 *
 * @returns {Promise<void>} Sends the updated user details in the response
 */
const updateUser = catchAsync(async (req, res) => {
  // 1) Create an error if user tries to update password data
  if (req.body.password) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'This route is not for password updates! Please use auth/reset-password');
  }
  const user = await userService.updateUserById(req.params.userId, req.body);
  await auditService.recordAuditSafe({
    action: 'user.updated',
    resourceType: 'user',
    resourceId: user._id,
    actor: req.user,
    requestId: req.id,
    metadata: { fields: Object.keys(req.body) },
  });
  res.send(user);
});

/**
 * Delete a user and their associated profile.
 *
 * @param {Object} req - Express request object.
 * @param {Object} req.params - Request parameters.
 * @param {string} req.params.userId - ID of the user to delete.
 * @param {Object} req.user - Authenticated user object.
 * @param {Object} res - Express response object.
 * @returns {Promise<void>} - A promise that resolves when the user and profile are deleted.
 */
const deleteUser = catchAsync(async (req, res) => {
  const result = await softDeleteService.deleteResource({
    type: 'user',
    id: req.params.userId,
    actor: req.user,
    reason: (req.body && req.body.reason) || req.query.reason,
    requestId: req.id,
  });
  res.set('X-Deletion-Batch-Id', result.batchId).status(httpStatus.NO_CONTENT).send();
});

/**
 * Deactivates the user's account and updates the profile status.
 *
 * @function deleteMyAccount
 * @async
 * @param {Object} req - Express request object.
 * @param {Object} req.user - User object attached to the request.
 * @param {string} req.user.id - ID of the user.
 * @param {Object} res - Express response object.
 * @throws {ApiError} If the account does not exist.
 * @returns {void}
 */
const deleteMyAccount = catchAsync(async (req, res) => {
  // Find user document and deactivate it
  const user = await userService.deactivateUser(req.user.id);
  const profileId = user.profile && (user.profile._id || user.profile);
  if (profileId) {
    await factoryService.updateDoc(Profile, profileId, { profile_status: false });
  }
  await auditService.recordAuditSafe({
    action: 'user.deactivated',
    resourceType: 'user',
    resourceId: req.user._id,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

/**
 * Change another user's role (admin only).
 */
const updateUserRole = catchAsync(async (req, res) => {
  const { user, previousRole, changed, sessionsRevoked, effectiveBefore, effectiveAfter } = await userService.updateUserRole(
    req.params.userId,
    req.body.role,
    req.user
  );
  if (changed) {
    await auditService.recordAuditSafe({
      action: 'user.role_changed',
      resourceType: 'user',
      resourceId: user._id,
      actor: req.user,
      requestId: req.id,
      metadata: { fromRole: previousRole, toRole: user.role, sessionsRevoked, effectiveBefore, effectiveAfter },
    });
  }
  res.status(httpStatus.OK).json({ status: 'success', user });
});

/**
 * Trigger a password-reset email for another user (admin only) and revoke
 * their existing refresh sessions.
 */
const resetUserPassword = catchAsync(async (req, res) => {
  assertAdmin(req);
  const user = await userService.getUserById(req.params.userId);
  if (!user.isEmailVerified) {
    const verifyEmailToken = await tokenService.generateVerifyEmailToken(user);
    await authEmailService.enqueueVerificationEmail({ email: user.email, token: verifyEmailToken, userId: user._id });
    await auditService.recordAuditSafe({
      action: 'auth.verification_email_sent',
      resourceType: 'user',
      resourceId: user._id,
      actor: req.user,
      requestId: req.id,
      metadata: { reason: 'admin_password_reset_unverified' },
    });
    return res.status(httpStatus.ACCEPTED).json({ status: 'success', message: 'Verification email sent' });
  }
  const resetPasswordToken = await tokenService.generateResetPasswordToken(user.email);
  if (resetPasswordToken) {
    await authEmailService.enqueuePasswordResetEmail({ email: user.email, token: resetPasswordToken, userId: user._id });
  }
  const sessionsRevoked = await sessionService.revokeAllSessions(user._id);
  await auditService.recordAuditSafe({
    action: 'user.password_reset_requested',
    resourceType: 'user',
    resourceId: user._id,
    actor: req.user,
    requestId: req.id,
    metadata: { sessionsRevoked },
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', message: 'Password reset email sent' });
});

/**
 * List a target user's active sessions (admin only).
 */
const getUserSessions = catchAsync(async (req, res) => {
  assertAdmin(req);
  const user = await userService.getUserById(req.params.userId);
  const sessions = await sessionService.listSessions(user._id);
  res.status(httpStatus.OK).json({ status: 'success', sessions });
});

/**
 * Revoke one target session (admin only).
 */
const revokeUserSession = catchAsync(async (req, res) => {
  assertAdmin(req);
  const user = await userService.getUserById(req.params.userId);
  const session = await sessionService.revokeSession(user._id, req.params.sessionId);
  await auditService.recordAuditSafe({
    action: 'user.session_revoked',
    resourceType: 'session',
    resourceId: session._id,
    actor: req.user,
    requestId: req.id,
    metadata: { userId: user._id },
  });
  res.status(httpStatus.NO_CONTENT).send();
});

/**
 * Revoke all of a target user's sessions (admin only).
 */
const revokeUserSessions = catchAsync(async (req, res) => {
  assertAdmin(req);
  const user = await userService.getUserById(req.params.userId);
  const revoked = await sessionService.revokeAllSessions(user._id);
  await auditService.recordAuditSafe({
    action: 'user.sessions_revoked',
    resourceType: 'user',
    resourceId: user._id,
    actor: req.user,
    requestId: req.id,
    metadata: { revoked },
  });
  res.status(httpStatus.OK).json({ status: 'success', revoked });
});

module.exports = {
  createUser,
  getUsers,
  getUser,
  getReviews,
  getMyPermissions,
  updateUser,
  deleteUser,
  deleteMyAccount,
  updateUserRole,
  resetUserPassword,
  getUserSessions,
  revokeUserSession,
  revokeUserSessions,
};
