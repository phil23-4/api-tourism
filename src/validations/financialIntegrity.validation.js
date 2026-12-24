const Joi = require('joi');

const report = {
  query: Joi.object().keys({
    currency: Joi.string().valid('USD', 'ZiG'),
    limit: Joi.number().integer().min(1).max(100).default(50),
  }),
};

module.exports = { report };
