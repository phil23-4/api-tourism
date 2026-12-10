const Joi = require('joi');

const deleteReason = {
  query: Joi.object().keys({
    reason: Joi.string().trim().max(500),
  }),
  body: Joi.object().keys({
    reason: Joi.string().trim().max(500),
  }),
};

module.exports = { deleteReason };
