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
    booking: Joi.string().custom(objectId),
    user: Joi.string().custom(objectId),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const issueInvoice = {
  body: Joi.object().keys({
    bookingId: Joi.string().custom(objectId).required(),
    dueAt: Joi.date().iso(),
  }),
};

const voidInvoice = {
  ...invoiceId,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(500).allow(null),
    })
    .default({}),
};

const issueCreditNote = {
  ...invoiceId,
  body: Joi.object().keys({
    amountMinor: Joi.number().integer().min(1).required(),
    reason: Joi.string().trim().min(1).max(500).required(),
  }),
};

module.exports = { invoiceId, listInvoices, issueInvoice, voidInvoice, issueCreditNote };
