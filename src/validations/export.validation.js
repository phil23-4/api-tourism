const Joi = require('joi');
const { objectId } = require('./custom.validation');

const createExport = {
  body: Joi.object().keys({
    kind: Joi.string().trim().max(100).required(),
    format: Joi.string().valid('csv', 'jsonl').default('csv'),
    filters: Joi.object().unknown(true).default({}),
  }),
};

const listExports = {
  query: Joi.object().keys({
    status: Joi.string().valid('queued', 'processing', 'completed', 'failed', 'expired'),
    kind: Joi.string().max(100),
    requestedBy: Joi.string().custom(objectId),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getExport = {
  params: Joi.object().keys({
    exportId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { createExport, listExports, getExport };
