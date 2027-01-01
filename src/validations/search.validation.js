const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');

const autocomplete = {
  query: Joi.object().keys({
    q: Joi.string().trim().min(2).max(60).required(),
    limit: Joi.number().integer().min(1).max(10),
    type: Joi.string().valid(...DISCOVERY_TARGET_TYPES),
  }),
};

const similarTours = {
  params: Joi.object().keys({
    tourId: Joi.string().custom(objectId).required(),
  }),
  query: Joi.object().keys({
    limit: Joi.number().integer().min(1).max(10),
  }),
};

module.exports = { autocomplete, similarTours };
