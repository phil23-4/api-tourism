const Joi = require('joi');

const username = Joi.string().trim().min(3).max(30);
const email = Joi.string().trim().lowercase().max(254).email();

const deleteReason = {
  query: Joi.object().keys({
    reason: Joi.string().trim().max(500),
  }),
  body: Joi.object().keys({
    reason: Joi.string().trim().max(500),
  }),
};

module.exports = { deleteReason, username, email };
