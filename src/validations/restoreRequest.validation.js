const Joi = require('joi');
const { objectId } = require('./custom.validation');

const RESOURCE_TYPES = ['user', 'profile', 'attraction', 'tour', 'destination', 'review'];

const create = {
  body: Joi.object().keys({
    resourceType: Joi.string()
      .valid(...RESOURCE_TYPES)
      .required(),
    resourceId: Joi.string().custom(objectId).required(),
    reason: Joi.string().trim().min(5).max(500).required(),
  }),
};

const list = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'approved', 'rejected', 'cancelled'),
    resourceType: Joi.string().valid(...RESOURCE_TYPES),
  }),
};

const decide = {
  params: Joi.object().keys({
    requestId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    status: Joi.string().valid('approved', 'rejected').required(),
    decisionReason: Joi.string().trim().max(500).allow(''),
  }),
};

const mine = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'approved', 'rejected', 'cancelled'),
  }),
};

const cancel = {
  params: Joi.object().keys({
    requestId: Joi.string().custom(objectId).required(),
  }),
};

const listDeleted = {
  query: Joi.object().keys({
    resourceType: Joi.string()
      .valid(...RESOURCE_TYPES)
      .required(),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const purge = {
  params: Joi.object().keys({
    resourceType: Joi.string()
      .valid(...RESOURCE_TYPES)
      .required(),
    id: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { create, list, mine, cancel, decide, listDeleted, purge };
