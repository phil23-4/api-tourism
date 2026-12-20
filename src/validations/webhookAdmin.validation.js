const Joi = require('joi');
const { objectId } = require('./custom.validation');

const listWebhookEvents = {
  query: Joi.object().keys({
    provider: Joi.string().valid('stripe', 'paynow'),
    status: Joi.string().valid('processing', 'processed', 'failed', 'ignored'),
    type: Joi.string().trim().max(100),
    eventId: Joi.string().trim().max(200),
    payment: Joi.string().custom(objectId),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getWebhookEvent = {
  params: Joi.object().keys({
    webhookEventId: Joi.string().custom(objectId).required(),
  }),
};

const replayWebhookEvent = {
  ...getWebhookEvent,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(1000).allow(null),
    })
    .default({}),
};

module.exports = { listWebhookEvents, getWebhookEvent, replayWebhookEvent };
