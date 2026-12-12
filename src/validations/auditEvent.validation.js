const Joi = require('joi');
const { objectId } = require('./custom.validation');

const list = {
  query: Joi.object().keys({
    action: Joi.string(),
    resourceType: Joi.string().valid(
      'user',
      'profile',
      'attraction',
      'tour',
      'destination',
      'review',
      'booking',
      'payment',
      'refund',
      'payout'
    ),
    resourceId: Joi.string().custom(objectId),
    batchId: Joi.string(),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

module.exports = { list };
