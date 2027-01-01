const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');

const targetType = Joi.string().valid(...DISCOVERY_TARGET_TYPES);

const list = {
  query: Joi.object().keys({
    type: targetType,
    limit: Joi.number().integer().min(1).max(50),
  }),
};

const record = {
  body: Joi.object().keys({
    targetType: targetType.required(),
    targetId: Joi.string().custom(objectId).required(),
  }),
};

const remove = {
  params: Joi.object().keys({
    targetType: targetType.required(),
    targetId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { list, record, remove };
