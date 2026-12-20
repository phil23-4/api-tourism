const Joi = require('joi');
const { objectId } = require('./custom.validation');

const dateOnly = (value, helpers) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return helpers.message('"{{#label}}" must be a YYYY-MM-DD date');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return helpers.message('"{{#label}}" must be a valid calendar date');
  }
  return value;
};

const isoDate = Joi.string().custom(dateOnly);

const bookingIdParams = Joi.object().keys({
  bookingId: Joi.string().custom(objectId).required(),
});

const createBooking = {
  body: Joi.object().keys({
    tour: Joi.string().custom(objectId).required(),
    departureDate: isoDate.required(),
    partySize: Joi.number().integer().min(1).max(100).required(),
    notes: Joi.string().trim().max(1000).allow(''),
    promoCode: Joi.string().trim().max(50),
    giftCardCode: Joi.string().trim().max(80),
    depositPercentage: Joi.number().integer().min(1).max(99),
    balanceDueAt: Joi.date().iso(),
  }),
};

const listBookings = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'confirmed', 'completed', 'cancelled', 'no-show'),
    paymentStatus: Joi.string().valid(
      'unpaid',
      'requires_payment',
      'deposit_paid',
      'paid',
      'failed',
      'refunded',
      'partially_refunded'
    ),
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
    date: isoDate,
  }),
};

module.exports = { createBooking, listBookings, getBooking, cancelBooking, bookingAction, availability };
