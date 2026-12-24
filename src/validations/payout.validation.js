const Joi = require('joi');
const { objectId } = require('./custom.validation');

const payoutIdParams = Joi.object().keys({
  payoutId: Joi.string().custom(objectId).required(),
});

const createPayout = {
  body: Joi.object().keys({
    recipient: Joi.string().custom(objectId).required(),
    amountMinor: Joi.number().integer().min(1).required(),
    currency: Joi.string().valid('USD', 'ZiG').required(),
    provider: Joi.string().valid('stripe_connect', 'paynow', 'manual').required(),
    providerAccountId: Joi.string().trim().max(200),
    booking: Joi.string().custom(objectId),
    reference: Joi.string().trim().max(200).allow(''),
    notes: Joi.string().trim().max(1000).allow(''),
  }),
};

const listPayouts = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'processing', 'paid', 'partially_reversed', 'failed'),
    provider: Joi.string().valid('stripe_connect', 'paynow', 'manual'),
    currency: Joi.string().valid('USD', 'ZiG'),
    recipient: Joi.string().custom(objectId),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    sortBy: Joi.string().pattern(/^(createdAt|amountMinor|processedAt)(:(asc|desc))?$/),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getPayout = {
  params: payoutIdParams,
};

const markPaid = {
  params: payoutIdParams,
  body: Joi.object().keys({
    reference: Joi.string().trim().max(200).allow(''),
  }),
};

const failPayout = {
  params: payoutIdParams,
  body: Joi.object().keys({
    reason: Joi.string().trim().max(500).allow(''),
  }),
};

module.exports = { createPayout, listPayouts, getPayout, markPaid, failPayout };
