const Joi = require('joi');
const { objectId } = require('./custom.validation');

const listNotifications = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'processing', 'sent', 'failed', 'skipped'),
    type: Joi.string().trim().max(100),
    channel: Joi.string().valid('email', 'sms', 'whatsapp'),
    template: Joi.string().trim().max(120),
    recipient: Joi.string().trim().max(254),
    booking: Joi.string().custom(objectId),
    user: Joi.string().custom(objectId),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getNotification = {
  params: Joi.object().keys({
    notificationId: Joi.string().custom(objectId).required(),
  }),
};

const retryNotification = {
  ...getNotification,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(1000).allow(null),
    })
    .default({}),
};

module.exports = { listNotifications, getNotification, retryNotification };
