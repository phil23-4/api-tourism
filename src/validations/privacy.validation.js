const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { CONSENT_PURPOSES, PRIVACY_REQUEST_TYPES, PRIVACY_REQUEST_STATUSES } = require('../config/privacy');

const requestIdParams = {
  params: Joi.object().keys({
    requestId: Joi.string().custom(objectId).required(),
  }),
};

const listRequests = {
  query: Joi.object().keys({
    status: Joi.string().valid(...PRIVACY_REQUEST_STATUSES),
    type: Joi.string().valid(...PRIVACY_REQUEST_TYPES),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const setConsent = {
  params: Joi.object().keys({
    purpose: Joi.string()
      .valid(...CONSENT_PURPOSES)
      .required(),
  }),
  body: Joi.object().keys({
    granted: Joi.boolean().required(),
  }),
};

const createAccessRequest = {
  body: Joi.object().keys({
    reason: Joi.string().trim().max(500),
  }),
};

const createErasureRequest = {
  body: Joi.object().keys({
    currentPassword: Joi.string().required(),
    mfaCode: Joi.string().trim().min(6).max(20),
    reason: Joi.string().trim().max(500),
    confirm: Joi.boolean().valid(true).required(),
  }),
};

const decideRequest = {
  ...requestIdParams,
  body: Joi.object().keys({
    decision: Joi.string().valid('approve', 'reject').required(),
    note: Joi.string().trim().max(1000),
  }),
};

module.exports = {
  requestIdParams,
  listRequests,
  setConsent,
  createAccessRequest,
  createErasureRequest,
  decideRequest,
};
