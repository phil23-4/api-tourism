const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');

const targetType = Joi.string().valid(...DISCOVERY_TARGET_TYPES);

const list = {
  query: Joi.object().keys({
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const create = {
  body: Joi.object().keys({
    name: Joi.string().trim().min(1).max(80).required(),
    description: Joi.string().trim().allow('', null).max(500),
  }),
};

const wishlistId = {
  params: Joi.object().keys({
    wishlistId: Joi.string().custom(objectId).required(),
  }),
};

const update = {
  ...wishlistId,
  body: Joi.object()
    .keys({
      name: Joi.string().trim().min(1).max(80),
      description: Joi.string().trim().allow('', null).max(500),
    })
    .min(1),
};

const addItem = {
  ...wishlistId,
  body: Joi.object().keys({
    targetType: targetType.required(),
    targetId: Joi.string().custom(objectId).required(),
    note: Joi.string().trim().allow('', null).max(500),
  }),
};

const itemParams = {
  params: Joi.object().keys({
    wishlistId: Joi.string().custom(objectId).required(),
    targetType: targetType.required(),
    targetId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { list, create, wishlistId, update, addItem, removeItem: itemParams };
