const Joi = require('joi');
const { objectId } = require('./custom.validation');

const bookingIdParams = Joi.object().keys({
  bookingId: Joi.string().custom(objectId).required(),
});

const createBooking = {
  body: Joi.object().keys({
    tour: Joi.string().custom(objectId).required(),
    departureDate: Joi.date().iso().required(),
    partySize: Joi.number().integer().min(1).max(100).required(),
    notes: Joi.string().trim().max(1000).allow(''),
  }),
};

const listBookings = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'confirmed', 'completed', 'cancelled', 'no-show'),
    paymentStatus: Joi.string().valid('unpaid', 'requires_payment', 'paid', 'failed', 'refunded', 'partially_refunded'),
    tour: Joi.string().custom(objectId),
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    sortBy: Joi.string().pattern(/^(createdAt|departureDate|totalPriceMinor)(:(asc|desc))?$/),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const getBooking = {
  params: bookingIdParams,
};

const cancelBooking = {
  params: bookingIdParams,
  body: Joi.object().keys({
    reason: Joi.string().trim().max(500).allow(''),
  }),
};

const bookingAction = {
  params: bookingIdParams,
};

const availability = {
  params: Joi.object().keys({
    tourId: Joi.string().custom(objectId).required(),
  }),
  query: Joi.object().keys({
    date: Joi.date().iso(),
  }),
};

module.exports = { createBooking, listBookings, getBooking, cancelBooking, bookingAction, availability };
