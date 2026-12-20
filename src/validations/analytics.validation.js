const Joi = require('joi');

const dateRange = {
  from: Joi.date().iso(),
  to: Joi.date().iso(),
  currency: Joi.string().valid('USD', 'ZiG'),
};

const revenue = {
  query: Joi.object().keys({
    ...dateRange,
    granularity: Joi.string().valid('day', 'week', 'month').default('day'),
  }),
};

const topTours = {
  query: Joi.object().keys({
    ...dateRange,
    limit: Joi.number().integer().min(1).max(50).default(10),
  }),
};

const topDestinations = {
  query: Joi.object().keys({
    ...dateRange,
    limit: Joi.number().integer().min(1).max(50).default(10),
  }),
};

const conversion = {
  query: Joi.object().keys({
    from: Joi.date().iso(),
    to: Joi.date().iso(),
  }),
};

const cancellations = {
  query: Joi.object().keys(dateRange),
};

const guideEarnings = {
  query: Joi.object().keys({
    ...dateRange,
    limit: Joi.number().integer().min(1).max(500).default(100),
  }),
};

module.exports = { revenue, topTours, topDestinations, conversion, cancellations, guideEarnings };
