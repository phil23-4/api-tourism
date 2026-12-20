const Joi = require('joi');
const { objectId } = require('./custom.validation');

const createTicket = {
  body: Joi.object().keys({
    subject: Joi.string().trim().min(3).max(200).required(),
    category: Joi.string().valid('booking', 'payment', 'account', 'tour', 'other').default('other'),
    message: Joi.string().trim().min(1).max(50000).required(),
    name: Joi.string().trim().min(1).max(150).allow(null, ''),
    email: Joi.string().trim().lowercase().email().max(254).allow(null, ''),
    phone: Joi.string().trim().min(3).max(40).allow(null, ''),
  }),
};

const requesterTicket = {
  params: Joi.object().keys({
    ticketId: Joi.string().custom(objectId).required(),
  }),
};

const replyToTicket = {
  ...requesterTicket,
  body: Joi.object().keys({
    body: Joi.string().trim().min(1).max(50000).required(),
  }),
};

const updateTicket = {
  ...requesterTicket,
  body: Joi.object()
    .keys({
      status: Joi.string().valid('new', 'open', 'pending', 'resolved', 'closed'),
      expectedStatus: Joi.string().valid('new', 'open', 'pending', 'resolved', 'closed'),
      priority: Joi.string().valid('low', 'normal', 'high', 'urgent'),
      assigneeId: Joi.string().custom(objectId).allow(null),
    })
    .min(1),
};

module.exports = { createTicket, requesterTicket, replyToTicket, updateTicket };
