const Joi = require('joi');
const { objectId } = require('./custom.validation');

const listTickets = {
  query: Joi.object().keys({
    status: Joi.string().valid('new', 'open', 'pending', 'resolved', 'closed'),
    category: Joi.string().valid('booking', 'payment', 'account', 'tour', 'other'),
    priority: Joi.string().valid('low', 'normal', 'high', 'urgent'),
    source: Joi.string().valid('contact', 'booking_inquiry', 'email', 'admin', 'other'),
    assignee: Joi.string().custom(objectId),
    user: Joi.string().custom(objectId),
    booking: Joi.string().custom(objectId),
    email: Joi.string().trim().max(254).email(),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getTicket = {
  params: Joi.object().keys({
    ticketId: Joi.string().custom(objectId).required(),
  }),
  query: Joi.object().keys({
    messagesPage: Joi.number().integer().min(1),
    messagesLimit: Joi.number().integer().min(1).max(100),
  }),
};

module.exports = { listTickets, getTicket };
