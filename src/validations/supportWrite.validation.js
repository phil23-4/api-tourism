const Joi = require('joi');
const { objectId } = require('./custom.validation');

const replyToTicket = {
  params: Joi.object().keys({
    ticketId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    body: Joi.string().trim().min(1).max(50000).required(),
    subject: Joi.string().trim().min(1).max(300).allow(null),
  }),
};

module.exports = { replyToTicket };
