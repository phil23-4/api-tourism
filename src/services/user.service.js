const httpStatus = require('http-status');
const { User, Token } = require('../models');
const ApiError = require('../utils/ApiError');
const { tokenTypes } = require('../config/tokens');

/**
 * Create a user
 * @param {Object} userBody
 * @returns {Promise<User>}
 */
const createUser = async (userBody) => {
  if (await User.isEmailTaken(userBody.email)) {
    throw new ApiError(httpStatus.CONFLICT, 'Email already taken', true, '', 'EMAIL_TAKEN');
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

/**
 * Update user by id
 * @param {ObjectId} userId
 * @param {Object} updateBody
 * @returns {Promise<User>}
 */
const updateUserById = async (userId, updateBody) => {
  const user = await getUserById(userId);
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, 'User not found');
  }
  const updates = { ...updateBody };
  if (updates.email) {
    updates.email = String(updates.email).trim().toLowerCase();
    if (await User.isEmailTaken(updates.email, userId)) {
      throw new ApiError(httpStatus.CONFLICT, 'Email already taken', true, '', 'EMAIL_TAKEN');
    }
  }

  const storedEmail = String(user.email || '')
    .trim()
    .toLowerCase();
  if (updates.email && updates.email !== storedEmail) {
    updates.isEmailVerified = false;
    // Old verification links must not verify the new address; reset links sent
    // to the previous address should no longer work either.
    await Token.deleteMany({
      user: user._id,
      type: { $in: [tokenTypes.VERIFY_EMAIL, tokenTypes.RESET_PASSWORD] },
    });
  }

  Object.assign(user, updates);
  await user.save();
  return user;
};

module.exports = {
  createUser,
  queryUsers,
  getUserById,
  getUserByEmail,
  getUserByEmailIncludingDeleted,
  isUsernameTaken,
  updateUserById,
};
