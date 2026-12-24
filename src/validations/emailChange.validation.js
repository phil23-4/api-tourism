const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { email } = require('./common.validation');

const requestEmailChange = {
  body: Joi.object().keys({
    newEmail: email.required(),
    currentPassword: Joi.string().required(),
    mfaCode: Joi.string().trim().min(1).max(64),
  }),
};

const adminRequestEmailChange = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId).required(),
  }),
  body: requestEmailChange.body,
};

const confirmEmailChange = {
  query: Joi.object().keys({
    token: Joi.string(),
  }),
  body: Joi.object().keys({
    token: Joi.string(),
  }),
};

module.exports = { requestEmailChange, adminRequestEmailChange, confirmEmailChange };
