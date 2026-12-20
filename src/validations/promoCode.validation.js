const Joi = require('joi');
const { objectId } = require('./custom.validation');

const promoCodeId = {
  params: Joi.object().keys({
    promoCodeId: Joi.string().custom(objectId).required(),
  }),
};

const promoFields = {
  description: Joi.string().trim().max(500).allow(null),
  discountType: Joi.string().valid('percentage', 'fixed'),
  value: Joi.number().integer().min(1),
  currency: Joi.string().valid('USD', 'ZiG'),
  minSpendMinor: Joi.number().integer().min(0),
  maxDiscountMinor: Joi.number().integer().min(1).allow(null),
  usageLimit: Joi.number().integer().min(1).allow(null),
  perUserLimit: Joi.number().integer().min(1).allow(null),
  firstBookingOnly: Joi.boolean(),
  validFrom: Joi.date().iso().allow(null),
  validUntil: Joi.date().iso().allow(null),
  appliesToTours: Joi.array().items(Joi.string().custom(objectId)).unique(),
  active: Joi.boolean(),
};

const listPromoCodes = {
  query: Joi.object().keys({
    active: Joi.boolean(),
    code: Joi.string().trim().max(50),
    currency: Joi.string().valid('USD', 'ZiG'),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const createPromoCode = {
  body: Joi.object()
    .keys({
      ...promoFields,
      code: Joi.string()
        .trim()
        .pattern(/^[A-Za-z0-9_-]{3,50}$/)
        .required(),
      discountType: Joi.string().valid('percentage', 'fixed').required(),
      value: Joi.number().integer().min(1).required(),
      currency: Joi.string().valid('USD', 'ZiG').required(),
    })
    .custom((value, helpers) => {
      if (value.discountType === 'percentage' && value.value > 100) {
        return helpers.message('Percentage promotions cannot exceed 100');
      }
      if (value.validFrom && value.validUntil && new Date(value.validFrom) >= new Date(value.validUntil)) {
        return helpers.message('validFrom must be before validUntil');
      }
      return value;
    }),
};

const updatePromoCode = {
  ...promoCodeId,
  body: Joi.object().keys(promoFields).min(1),
};

module.exports = { promoCodeId, listPromoCodes, createPromoCode, updatePromoCode };
