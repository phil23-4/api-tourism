const Joi = require('joi');
const { objectId } = require('./custom.validation');

const scheduleId = {
  params: Joi.object().keys({
    scheduleId: Joi.string().custom(objectId).required(),
  }),
};

const bookingId = {
  params: Joi.object().keys({
    bookingId: Joi.string().custom(objectId).required(),
  }),
};

const listSchedules = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending_deposit', 'deposit_paid', 'completed', 'cancelled'),
    booking: Joi.string().custom(objectId),
    dueBefore: Joi.date().iso(),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const createSchedule = {
  body: Joi.object().keys({
    booking: Joi.string().custom(objectId).required(),
    depositPercentage: Joi.number().integer().min(1).max(99).required(),
    balanceDueAt: Joi.date().iso(),
  }),
};

const createForBooking = {
  ...bookingId,
  body: Joi.object().keys({
    depositPercentage: Joi.number().integer().min(1).max(99).required(),
    balanceDueAt: Joi.date().iso(),
  }),
};

module.exports = { scheduleId, bookingId, listSchedules, createSchedule, createForBooking };
