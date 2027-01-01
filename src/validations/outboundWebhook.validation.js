const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { OUTBOUND_WEBHOOK_EVENTS } = require('../config/outboundWebhooks');

const event = Joi.string().valid(...OUTBOUND_WEBHOOK_EVENTS);
const webhookIdParam = { params: Joi.object().keys({ webhookId: Joi.string().custom(objectId).required() }) };

const list = {
  query: Joi.object().keys({
    active: Joi.boolean(),
    event,
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const create = {
  body: Joi.object().keys({
    name: Joi.string().trim().min(1).max(100).required(),
    url: Joi.string()
      .uri({ scheme: ['http', 'https'] })
      .max(2048)
      .required(),
    events: Joi.array().items(event).min(1).max(OUTBOUND_WEBHOOK_EVENTS.length).unique().required(),
    active: Joi.boolean(),
  }),
};

const update = {
  ...webhookIdParam,
  body: Joi.object()
    .keys({
      name: Joi.string().trim().min(1).max(100),
      url: Joi.string()
        .uri({ scheme: ['http', 'https'] })
        .max(2048),
      events: Joi.array().items(event).min(1).max(OUTBOUND_WEBHOOK_EVENTS.length).unique(),
      active: Joi.boolean(),
    })
    .min(1),
};

const webhookId = webhookIdParam;
const deliveryIdParam = { params: Joi.object().keys({ deliveryId: Joi.string().custom(objectId).required() }) };

const listDeliveries = {
  query: Joi.object().keys({
    webhook: Joi.string().custom(objectId),
    eventType: event,
    status: Joi.string().valid('pending', 'processing', 'retrying', 'delivered', 'dead_letter'),
    eventId: Joi.string().trim().max(100),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

module.exports = {
  list,
  create,
  update,
  webhookId,
  rotateSecret: webhookIdParam,
  deleteWebhook: webhookIdParam,
  listDeliveries,
  deliveryId: deliveryIdParam,
  retryDelivery: deliveryIdParam,
};
