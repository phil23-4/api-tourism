const Joi = require('joi');
const { objectId } = require('./custom.validation');

const coordinates = Joi.array().items(Joi.number()).length(2).required();

const image = Joi.object().keys({
  url: Joi.string().uri(),
  publicId: Joi.string(),
});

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
  image: Joi.array().items(image),
  description: Joi.string(),
});

const createAttraction = {
  body: Joi.object().keys({
    attractionName: Joi.string().trim().required(),
    altName: Joi.string(),
    category: Joi.string(),
    mainImage: image,
    images: Joi.array().items(image),
    summary: Joi.string(),
    description: Joi.string(),
    destination: Joi.string().custom(objectId),
    location: location.required(),
    openingHours: Joi.string(),
    highlightSpots: Joi.array().items(highlightSpot),
    isAccessibleForFree: Joi.boolean(),
    publicAccess: Joi.boolean(),
    slogan: Joi.string(),
  }),
};

const getAttractions = {
  query: Joi.object().keys({
    attractionName: Joi.string(),
    ratingsAverage: Joi.number().min(1).max(5),
    category: Joi.string(),
    slug: Joi.string(),
    destination: Joi.string().custom(objectId),
    sortBy: Joi.string(),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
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
  body: Joi.object()
    .keys({
      attractionName: Joi.string().trim(),
      altName: Joi.string(),
      category: Joi.string(),
      mainImage: image,
      images: Joi.array().items(image),
      summary: Joi.string(),
      description: Joi.string(),
      destination: Joi.string().custom(objectId),
      location,
      openingHours: Joi.string(),
      highlightSpots: Joi.array().items(highlightSpot),
      isAccessibleForFree: Joi.boolean(),
      publicAccess: Joi.boolean(),
      slogan: Joi.string(),
    })
    .min(1),
};

const deleteAttraction = {
  params: Joi.object().keys({
    attractionId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { createAttraction, getAttractions, getAttraction, updateAttraction, deleteAttraction };
