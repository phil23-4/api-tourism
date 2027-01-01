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
    startDate: Joi.date().iso().allow(null),
    endDate: Joi.date().iso().allow(null),
  }),
};

const itineraryId = {
  params: Joi.object().keys({
    itineraryId: Joi.string().custom(objectId).required(),
  }),
};

const update = {
  ...itineraryId,
  body: Joi.object()
    .keys({
      name: Joi.string().trim().min(1).max(80),
      description: Joi.string().trim().allow('', null).max(500),
      startDate: Joi.date().iso().allow(null),
      endDate: Joi.date().iso().allow(null),
    })
    .min(1),
};

const addItem = {
  ...itineraryId,
  body: Joi.object().keys({
    targetType: targetType.required(),
    targetId: Joi.string().custom(objectId).required(),
    day: Joi.number().integer().min(1).max(60).allow(null),
    order: Joi.number().integer().min(0).max(1000),
    note: Joi.string().trim().allow('', null).max(500),
  }),
};

const itemParams = {
  params: Joi.object().keys({
    itineraryId: Joi.string().custom(objectId).required(),
    targetType: targetType.required(),
    targetId: Joi.string().custom(objectId).required(),
  }),
};

const updateItem = {
  ...itemParams,
  body: Joi.object()
    .keys({
      day: Joi.number().integer().min(1).max(60).allow(null),
      order: Joi.number().integer().min(0).max(1000),
      note: Joi.string().trim().allow('', null).max(500),
    })
    .min(1),
};

module.exports = { list, create, itineraryId, update, addItem, removeItem: itemParams, updateItem };
