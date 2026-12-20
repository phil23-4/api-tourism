const Joi = require('joi');
const { objectId } = require('./custom.validation');

const listExceptions = {
  query: Joi.object().keys({
    status: Joi.string().valid('open', 'resolved'),
    order: Joi.string().custom(objectId),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const exceptionId = {
  params: Joi.object().keys({
    exceptionId: Joi.string().custom(objectId).required(),
  }),
};

const resolveException = {
  ...exceptionId,
  body: Joi.object().keys({
    resolution: Joi.string().trim().min(1).max(1000).required(),
  }),
};

module.exports = { listExceptions, exceptionId, resolveException };
