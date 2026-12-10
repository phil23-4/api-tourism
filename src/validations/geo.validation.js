const Joi = require('joi');

const latLng = (value, helpers) => {
  const parts = value.split(',');
  if (parts.length !== 2) {
    return helpers.message('"{{#label}}" must be in the format latitude,longitude');
  }

  const [lat, lng] = parts.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return helpers.message('"{{#label}}" must contain a valid latitude and longitude');
  }

  return value;
};

const latLngSchema = Joi.string()
  .custom(latLng)
  .required()
  .messages({ 'string.base': '"{{#label}}" must be a latitude,longitude string' });

const unit = Joi.string().valid('km', 'mi').required();

const within = {
  params: Joi.object().keys({
    distance: Joi.number().positive().max(20000).required(),
    latLng: latLngSchema,
    unit,
  }),
};

const distances = {
  params: Joi.object().keys({
    latLng: latLngSchema,
    unit,
  }),
};

module.exports = { within, distances };
