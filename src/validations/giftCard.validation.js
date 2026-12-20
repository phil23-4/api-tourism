const Joi = require('joi');
const { objectId } = require('./custom.validation');

const giftCardId = {
  params: Joi.object().keys({
    giftCardId: Joi.string().custom(objectId).required(),
  }),
};

const contactFields = {
  recipientName: Joi.string().trim().max(200).allow(null),
  recipientEmail: Joi.string().email().max(254).allow(null),
  purchaserName: Joi.string().trim().max(200).allow(null),
  purchaserEmail: Joi.string().email().max(254).allow(null),
  issuedTo: Joi.string().custom(objectId).allow(null),
  expiresAt: Joi.date().iso().allow(null),
  metadata: Joi.object().unknown(true),
};

const listGiftCards = {
  query: Joi.object().keys({
    status: Joi.string().valid('active', 'depleted', 'void', 'expired'),
    currency: Joi.string().valid('USD', 'ZiG'),
    search: Joi.string().trim().max(200),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const issueGiftCard = {
  body: Joi.object()
    .keys({
      code: Joi.string()
        .trim()
        .pattern(/^[A-Za-z0-9_-]{4,60}$/)
        .allow(null),
      amountMinor: Joi.number().integer().min(1).required(),
      currency: Joi.string().valid('USD', 'ZiG').required(),
      ...contactFields,
    })
    .custom((value, helpers) => {
      if (value.expiresAt && new Date(value.expiresAt).getTime() <= Date.now()) {
        return helpers.message('expiresAt must be in the future');
      }
      return value;
    }),
};

const updateGiftCard = {
  ...giftCardId,
  body: Joi.object().keys(contactFields).min(1),
};

const voidGiftCard = {
  ...giftCardId,
  body: Joi.object()
    .keys({
      reason: Joi.string().trim().max(500).allow(null),
    })
    .default({}),
};

const redeemGiftCard = {
  params: Joi.object().keys({
    bookingId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    code: Joi.string().trim().min(3).max(80).required(),
  }),
};

module.exports = {
  giftCardId,
  listGiftCards,
  issueGiftCard,
  updateGiftCard,
  voidGiftCard,
  redeemGiftCard,
};
