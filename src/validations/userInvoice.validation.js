const Joi = require('joi');
const { objectId } = require('./custom.validation');

const invoiceId = {
  params: Joi.object().keys({
    invoiceId: Joi.string().custom(objectId).required(),
  }),
};

const listInvoices = {
  query: Joi.object().keys({
    status: Joi.string().valid('issued', 'partially_credited', 'credited', 'paid', 'void'),
    currency: Joi.string().valid('USD', 'ZiG'),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const createShareLink = {
  ...invoiceId,
  body: Joi.object()
    .keys({
      expiresInDays: Joi.number().integer().min(1).max(90).default(30),
    })
    .default({}),
};

const shareLink = {
  params: Joi.object().keys({
    invoiceId: Joi.string().custom(objectId).required(),
    shareId: Joi.string().custom(objectId).required(),
  }),
};

const publicToken = {
  params: Joi.object().keys({
    token: Joi.string().trim().min(1).max(256).required(),
  }),
};

module.exports = { invoiceId, listInvoices, createShareLink, shareLink, publicToken };
