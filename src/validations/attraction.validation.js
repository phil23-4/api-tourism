const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { deleteReason } = require('./common.validation');

const coordinates = Joi.array().items(Joi.number()).length(2).required();

const location = Joi.object().keys({
  type: Joi.string().valid('Point').default('Point'),
  coordinates,
  name: Joi.string(),
  address: Joi.string(),
});

const highlightSpot = Joi.object().keys({
  name: Joi.string(),
  type: Joi.string().valid('Point').default('Point'),
  coordinates,
  description: Joi.string(),
});

const createAttraction = {
  body: Joi.object().keys({
    attractionName: Joi.string().trim().required(),
    altName: Joi.string(),
    category: Joi.string(),
    summary: Joi.string(),
    description: Joi.string(),
    destination: Joi.string().custom(objectId),
    location: location.required(),
    openingHours: Joi.string(),
    highlightSpots: Joi.array().items(highlightSpot).max(5),
    isAccessibleForFree: Joi.boolean(),
    publicAccess: Joi.boolean(),
    slogan: Joi.string(),
  }),
};

const getAttractions = {
  query: Joi.object().keys({
    attractionName: Joi.string(),
    ratingsAverage: Joi.alternatives().try(
      Joi.number().min(1).max(5),
      Joi.object({
        gte: Joi.number().min(1).max(5),
        lte: Joi.number().min(1).max(5),
      })
    ),
    category: Joi.string(),
    slug: Joi.string(),
    destination: Joi.string().custom(objectId),
    sortBy: Joi.string(),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
    cursor: Joi.string().max(2048),
    pagination: Joi.string().valid('page', 'cursor'),
  }),
};

const getAttraction = {
  params: Joi.object()
    .keys({
      attractionId: Joi.string().custom(objectId),
      slug: Joi.string(),
    })
    .or('attractionId', 'slug'),
};

const updateAttraction = {
  params: Joi.object().keys({
    attractionId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    attractionName: Joi.string().trim(),
    altName: Joi.string(),
    category: Joi.string(),
    summary: Joi.string(),
    description: Joi.string(),
    destination: Joi.string().custom(objectId),
    location,
    openingHours: Joi.string(),
    highlightSpots: Joi.array().items(highlightSpot).max(5),
    isAccessibleForFree: Joi.boolean(),
    publicAccess: Joi.boolean(),
    slogan: Joi.string(),
  }),
};

const deleteAttraction = {
  ...deleteReason,
  params: Joi.object().keys({
    attractionId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { createAttraction, getAttractions, getAttraction, updateAttraction, deleteAttraction };
