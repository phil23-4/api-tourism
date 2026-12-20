const Joi = require('joi');
const { objectId } = require('./custom.validation');

const createOrder = {
  body: Joi.object().keys({
    productId: Joi.string().trim().min(1).max(50).required(),
    provider: Joi.string().valid('stripe', 'paynow').required(),
    method: Joi.string().valid('card', 'other', 'ecocash', 'onemoney', 'innbucks', 'paynow').allow(null, ''),
    phone: Joi.string().trim().max(40).allow(null, ''),
    purchaserName: Joi.string().trim().min(1).max(200).required(),
    purchaserEmail: Joi.string().trim().lowercase().email().max(254).required(),
    recipientName: Joi.string().trim().max(200).allow(null, ''),
    recipientEmail: Joi.string().trim().lowercase().email().max(254).allow(null, ''),
  }),
};

const order = {
  params: Joi.object().keys({
    orderId: Joi.string().custom(objectId).required(),
  }),
};

const balance = {
  body: Joi.object().keys({
    code: Joi.string().trim().min(4).max(80).required(),
    email: Joi.string().trim().lowercase().email().max(254).required(),
  }),
};

module.exports = { createOrder, order, balance };
