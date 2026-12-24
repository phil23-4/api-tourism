const Joi = require('joi');
const { password, passwordByteLimit, objectId } = require('./custom.validation');
const { username, email } = require('./common.validation');

const register = {
  body: Joi.object().keys({
    email: email.required(),
    password: Joi.string().required().custom(password),
    username: username.required(),
  }),
};

const login = {
  body: Joi.object().keys({
    email: Joi.string().required(),
    password: Joi.string().custom(passwordByteLimit).required(),
  }),
};

const logout = {
  body: Joi.object().keys({
    refreshToken: Joi.string().required(),
  }),
};

const refreshTokens = {
  body: Joi.object().keys({
    refreshToken: Joi.string().required(),
  }),
};

const forgotPassword = {
  body: Joi.object().keys({
    email: email.required(),
  }),
};

const resetPassword = {
  query: Joi.object().keys({
    token: Joi.string(),
  }),
  body: Joi.object().keys({
    token: Joi.string(),
    password: Joi.string().required().custom(password),
  }),
};

const verifyEmail = {
  query: Joi.object().keys({
    token: Joi.string(),
  }),
  body: Joi.object().keys({
    token: Joi.string(),
  }),
};

const accountRestoreRequest = {
  body: Joi.object().keys({
    email: email.required(),
  }),
};

const accountRestoreConfirm = {
  body: Joi.object().keys({
    token: Joi.string().required(),
  }),
};

const changePassword = {
  body: Joi.object().keys({
    currentPassword: Joi.string().required(),
    password: Joi.string().required().custom(password),
  }),
};

const revokeSession = {
  params: Joi.object().keys({
    sessionId: Joi.string().custom(objectId).required(),
  }),
};

const revokeAllSessions = {
  query: Joi.object().keys({
    keepCurrent: Joi.boolean().default(true),
  }),
};

const verifyMfa = {
  body: Joi.object().keys({
    mfaToken: Joi.string().required(),
    code: Joi.string().trim().required().max(64),
  }),
};

const mfaPassword = {
  body: Joi.object().keys({
    password: Joi.string().required(),
  }),
};

const mfaCode = {
  body: Joi.object().keys({
    code: Joi.string().trim().required().max(64),
  }),
};

const mfaPasswordAndCode = {
  body: Joi.object().keys({
    password: Joi.string().required(),
    code: Joi.string().trim().required().max(64),
  }),
};

module.exports = {
  register,
  login,
  logout,
  refreshTokens,
  forgotPassword,
  resetPassword,
  verifyEmail,
  accountRestoreRequest,
  accountRestoreConfirm,
  changePassword,
  revokeSession,
  revokeAllSessions,
  verifyMfa,
  mfaPassword,
  mfaCode,
  mfaPasswordAndCode,
};
