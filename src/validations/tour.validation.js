const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { deleteReason } = require('./common.validation');

const location = Joi.object().keys({
  type: Joi.string().valid('Point').default('Point'),
  coordinates: Joi.array().items(Joi.number()).length(2),
  address: Joi.string(),
  description: Joi.string(),
  day: Joi.number().integer().min(1),
});

const createTour = {
  params: Joi.object().keys({
    attractionId: Joi.string().custom(objectId),
  }),
  body: Joi.object().keys({
    name: Joi.string().trim().required().min(10).max(40),
    category: Joi.string(),
    duration: Joi.number().integer().min(1).required(),
    maxGroupSize: Joi.number().integer().min(1).required(),
    difficulty: Joi.string().required().valid('easy', 'medium', 'difficult'),
    price: Joi.number().min(0).required(),
    priceDiscount: Joi.number().min(0),
    currency: Joi.string().valid('USD', 'ZiG'),
    summary: Joi.string(),
    description: Joi.string().required(),
    startDates: Joi.array().items(Joi.date()).min(1).required(),
    secretTour: Joi.boolean(),
    location,
    locations: Joi.array().items(location).min(1).required(),
    guides: Joi.array().items(Joi.string().custom(objectId)).min(1).required(),
    attraction: Joi.string().custom(objectId),
  }),
};

const getTours = {
  query: Joi.object().keys({
    name: Joi.string(),
    category: Joi.string(),
    difficulty: Joi.string().valid('easy', 'medium', 'difficult'),
    duration: Joi.number(),
    maxGroupSize: Joi.number(),
    price: Joi.number(),
    priceDiscount: Joi.number(),
    currency: Joi.string().valid('USD', 'ZiG'),
    ratingsAverage: Joi.alternatives().try(
      Joi.number().min(1).max(5),
      Joi.object({
        gte: Joi.number().min(1),
        lte: Joi.number().max(5),
      })
    ),
    slug: Joi.string(),
    attraction: Joi.string().custom(objectId),
    sortBy: Joi.string().pattern(
      /^(ratingsAverage|attraction|difficulty|duration|maxGroupSize|price|priceDiscount|currency|name|category)(:(asc|desc))?$/
    ),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
    cursor: Joi.string().max(2048),
    pagination: Joi.string().valid('page', 'cursor'),
  }),
};

const getTour = {
  params: Joi.object()
    .keys({
      tourId: Joi.string().custom(objectId).required(),
    })
    .messages({
      'object.missing': 'Must specify a tourId',
    }),
};

const getTourBySlug = {
  params: Joi.object().keys({
    slug: Joi.string().required(),
  }),
};

const updateTour = {
  params: Joi.object().keys({
    tourId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    name: Joi.string().trim().min(10).max(40),
    duration: Joi.number().integer().min(1),
    maxGroupSize: Joi.number().integer().min(1),
    difficulty: Joi.string().valid('easy', 'medium', 'difficult'),
    price: Joi.number().min(0),
    priceDiscount: Joi.number().min(0),
    currency: Joi.string().valid('USD', 'ZiG'),
    category: Joi.string(),
    summary: Joi.string(),
    description: Joi.string(),
    startDates: Joi.array().items(Joi.date()),
    secretTour: Joi.boolean(),
    location,
    locations: Joi.array().items(location),
    guides: Joi.array().items(Joi.string().custom(objectId)),
    attraction: Joi.string().custom(objectId),
  }),
};

const monthlyPlan = {
  params: Joi.object().keys({
    year: Joi.number().integer().min(1970).max(2100).required(),
  }),
};

const deleteTour = {
  ...deleteReason,
  params: Joi.object().keys({
    tourId: Joi.string().custom(objectId).required(),
  }),
};

module.exports = { createTour, getTours, getTour, getTourBySlug, updateTour, deleteTour, monthlyPlan };
