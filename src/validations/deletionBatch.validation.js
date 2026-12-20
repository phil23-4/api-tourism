const Joi = require('joi');
const { objectId } = require('./custom.validation');

const resourceTypes = ['user', 'profile', 'attraction', 'tour', 'destination', 'review'];

const listBatches = {
  query: Joi.object().keys({
    status: Joi.string().valid('in_progress', 'completed', 'failed'),
    rootResourceType: Joi.string().valid(...resourceTypes),
    actorId: Joi.string().custom(objectId),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getBatch = {
  params: Joi.object().keys({
    batchId: Joi.string().trim().min(1).max(100).required(),
  }),
};

const batchAction = {
  ...getBatch,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(1000).allow(null),
    })
    .default({}),
};

module.exports = { listBatches, getBatch, batchAction };
