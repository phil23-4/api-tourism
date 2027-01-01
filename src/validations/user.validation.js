const Joi = require('joi');
const { password, objectId } = require('./custom.validation');
const { deleteReason, username, email } = require('./common.validation');

const roleKey = Joi.string()
  .trim()
  .pattern(/^[a-z][a-zA-Z0-9_-]{1,63}$/);

const createUser = {
  body: Joi.object().keys({
    username: username.required(),
    email: email.required(),
    password: Joi.string().required().custom(password),
    role: roleKey.required(),
  }),
};

const getUsers = {
  query: Joi.object().keys({
    username: Joi.string(),
    role: Joi.string(),
    sortBy: Joi.string(),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
    cursor: Joi.string().max(2048),
    pagination: Joi.string().valid('page', 'cursor'),
  }),
};

const getUser = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId),
  }),
};

const getReviews = {
  query: Joi.object().keys({
    rating: Joi.alternatives().try(
      Joi.number().min(1).max(5),
      Joi.object({
        gte: Joi.number().min(1),
        lte: Joi.number().max(5),
      })
    ),
    user: Joi.string().custom(objectId),
    attraction: Joi.string().custom(objectId),
    tour: Joi.string().custom(objectId),
    sortBy: Joi.string().valid('rating', '-rating', 'createdAt', '-createdAt', 'popularity'),
    status: Joi.string().valid('published', 'flagged', 'hidden'),
    includeHidden: Joi.boolean(),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
    cursor: Joi.string().max(2048),
    pagination: Joi.string().valid('page', 'cursor'),
  }),
};
const updateUser = {
  params: Joi.object().keys({
    userId: Joi.required().custom(objectId),
  }),
  body: Joi.object()
    .keys({
      username,
      email,
      password: Joi.string().custom(password),
    })
    .min(1),
};

const deleteUser = {
  ...deleteReason,
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId),
  }),
};

const updateUserRole = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    role: roleKey.required(),
  }),
};

const resetUserPassword = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
};

const listUserSessions = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
};

const revokeUserSession = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
    sessionId: Joi.string().custom(objectId).required(),
  }),
};

const revokeUserSessions = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = {
  createUser,
  getUsers,
  getUser,
  getReviews,
  updateUser,
  deleteUser,
  updateUserRole,
  resetUserPassword,
  listUserSessions,
  revokeUserSession,
  revokeUserSessions,
};
