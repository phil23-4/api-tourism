const Joi = require('joi');

const updatePreferences = {
  body: Joi.object()
    .keys({
      bookingUpdates: Joi.boolean(),
      reminders: Joi.boolean(),
      reviewRequests: Joi.boolean(),
    })
    .min(1),
};

const unsubscribe = {
  query: Joi.object().keys({
    token: Joi.string().required(),
  }),
};

module.exports = { updatePreferences, unsubscribe };
