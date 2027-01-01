const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { auditActions, auditResourceTypes } = require('../config/audit');

const list = {
  query: Joi.object().keys({
    action: Joi.string().valid(...auditActions),
    resourceType: Joi.string().valid(...auditResourceTypes),
    resourceId: Joi.string().custom(objectId),
    batchId: Joi.string(),
    sortBy: Joi.string().valid('createdAt', '-createdAt'),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
    cursor: Joi.string().max(2048),
    pagination: Joi.string().valid('page', 'cursor'),
  }),
};

module.exports = { list };
