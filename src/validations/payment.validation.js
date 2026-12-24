const Joi = require('joi');
const { objectId } = require('./custom.validation');

const PAYMENT_STATUSES = [
  'requires_payment',
  'requires_action',
  'processing',
  'requires_capture',
  'requires_reconciliation',
  'succeeded',
  'failed',
  'cancelled',
  'partially_refunded',
  'refunded',
];

const paymentIdParams = Joi.object().keys({
  paymentId: Joi.string().custom(objectId).required(),
});

const refundIdParams = Joi.object().keys({
  refundId: Joi.string().custom(objectId).required(),
});

const createPayment = {
  body: Joi.object().keys({
    booking: Joi.string().custom(objectId).required(),
    provider: Joi.string().valid('stripe', 'paynow').required(),
    method: Joi.string().valid('card', 'ecocash', 'onemoney', 'innbucks', 'paynow', 'other'),
    phone: Joi.string()
      .trim()
      .pattern(/^\+?[0-9]{7,15}$/),
    returnUrl: Joi.string().uri().max(500),
  }),
};

const listPayments = {
  query: Joi.object().keys({
    status: Joi.string().valid(...PAYMENT_STATUSES),
    provider: Joi.string().valid('stripe', 'paynow'),
    booking: Joi.string().custom(objectId),
    user: Joi.string().custom(objectId),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    sortBy: Joi.string().pattern(/^(createdAt|amountMinor|paidAt)(:(asc|desc))?$/),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getPayment = {
  params: paymentIdParams,
};

const paymentAction = {
  params: paymentIdParams,
};

const createRefund = {
  params: paymentIdParams,
  body: Joi.object().keys({
    amountMinor: Joi.number().integer().min(1),
    reason: Joi.string().trim().max(500).allow(''),
    overridePolicy: Joi.boolean().default(false),
  }),
};

const listRefunds = {
  params: paymentIdParams,
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'requires_reconciliation', 'succeeded', 'failed'),
    type: Joi.string().valid('operator', 'cancellation', 'late_payment', 'chargeback'),
    sortBy: Joi.string().pattern(/^(createdAt|amountMinor)(:(asc|desc))?$/),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const completeRefund = {
  params: refundIdParams,
  body: Joi.object().keys({
    evidenceReference: Joi.string().trim().min(1).max(500).required(),
  }),
};

const ledger = {
  query: Joi.object().keys({
    type: Joi.string().valid(
      'charge',
      'refund',
      'payout',
      'adjustment',
      'provider_fee',
      'promo_discount',
      'gift_card_issue',
      'gift_card_purchase',
      'gift_card_reversal',
      'gift_card_redeem',
      'gift_card_void',
      'gift_card_refund'
    ),
    currency: Joi.string().valid('USD', 'ZiG'),
    direction: Joi.string().valid('in', 'out'),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    sortBy: Joi.string().pattern(/^(createdAt|amountMinor)(:(asc|desc))?$/),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

module.exports = {
  PAYMENT_STATUSES,
  createPayment,
  listPayments,
  getPayment,
  paymentAction,
  createRefund,
  listRefunds,
  completeRefund,
  ledger,
};
