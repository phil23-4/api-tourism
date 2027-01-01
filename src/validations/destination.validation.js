const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { deleteReason } = require('./common.validation');

const location = Joi.object().keys({
  type: Joi.string().valid('Point').default('Point'),
  coordinates: Joi.array().items(Joi.number()).length(2).required(),
});

const createDestination = {
  body: Joi.object().keys({
    name: Joi.string().trim().required(),
    summary: Joi.string().required(),
    description: Joi.string(),
    keywords: Joi.array().items(Joi.string()),
    location: location.required(),
  }),
};

const getDestinations = {
  query: Joi.object().keys({
    name: Joi.string(),
    sortBy: Joi.string(),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
    cursor: Joi.string().max(2048),
    pagination: Joi.string().valid('page', 'cursor'),
  }),
};

const getDestination = {
  params: Joi.object().keys({
    destinationId: Joi.string().custom(objectId).required(),
  }),
};

const updateDestination = {
  params: Joi.object().keys({
    destinationId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    name: Joi.string().trim(),
    summary: Joi.string(),
    description: Joi.string(),
    keywords: Joi.array().items(Joi.string()),
    location,
  }),
};

const deleteDestination = {
  ...deleteReason,
  params: Joi.object().keys({
    destinationId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { createDestination, getDestinations, getDestination, updateDestination, deleteDestination };
