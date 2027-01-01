const Joi = require('joi');
const { objectId } = require('./custom.validation');
const { deleteReason } = require('./common.validation');

const createReview = {
  params: Joi.object()
    .keys({
      tourId: Joi.string().custom(objectId),
      attractionId: Joi.string().custom(objectId),
    })
    .nand('tourId', 'attractionId')
    .messages({
      'object.nand': 'Review must belong to either a tour or attraction, not both',
    }),
  body: Joi.object().keys({
    tour: Joi.string().custom(objectId),
    attraction: Joi.string().custom(objectId),
    review: Joi.string().trim().required().min(10).max(500).messages({
      'string.base': 'Review must be a text',
      'string.empty': 'Review cannot be empty',
      'string.min': 'Review must be at least 10 characters long',
      'string.max': 'Review cannot exceed 500 characters',
      'any.required': 'Review is required',
    }),
    rating: Joi.number().required().min(1).max(5).precision(1).messages({
      'number.base': 'Rating must be a number',
      'number.min': 'Rating must be at least 1.0',
      'number.max': 'Rating cannot exceed 5.0',
      'any.required': 'Rating is required',
    }),
  }),
};

const getReviews = {
  params: Joi.object()
    .keys({
      tourId: Joi.string().custom(objectId).optional(),
      attractionId: Joi.string().custom(objectId).optional(),
    })
    .nand('tourId', 'attractionId')
    .messages({
      'object.nand': 'You can specify either a tour or attraction, or none',
    }),
  query: Joi.object().keys({
    rating: Joi.alternatives().try(
      Joi.number().min(1).max(5),
      Joi.object({
        gte: Joi.number().min(1),
        lte: Joi.number().max(5),
      })
    ),
    user: Joi.string().custom(objectId),
    attraction: Joi.string().custom(objectId),
    tour: Joi.string().custom(objectId),
    sortBy: Joi.string().valid('rating', '-rating', 'createdAt', '-createdAt', 'popularity'),
    status: Joi.string().valid('published', 'flagged', 'hidden'),
    includeHidden: Joi.boolean(),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
    cursor: Joi.string().max(2048),
    pagination: Joi.string().valid('page', 'cursor'),
  }),
};

const getReview = {
  params: Joi.object()
    .keys({
      reviewId: Joi.string().custom(objectId).required(),
      tourId: Joi.string().custom(objectId).optional(),
      attractionId: Joi.string().custom(objectId).optional(),
    })
    .nand('tourId', 'attractionId')
    .messages({
      'object.nand': 'Must specify either tourId or attractionId, or none',
    }),
};

const updateReview = {
  params: Joi.object().keys({
    reviewId: Joi.string().custom(objectId).required(),
    tourId: Joi.string().custom(objectId),
    attractionId: Joi.string().custom(objectId),
  }),
  body: Joi.object()
    .keys({
      review: Joi.string().trim().min(10).max(500),
      rating: Joi.number().min(1).max(5),
    })
    .or('review', 'rating')
    .messages({
      'object.missing': 'Must provide at least one field to update',
    }),
};

const deleteReview = {
  ...deleteReason,
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId),
    reviewId: Joi.string().custom(objectId),
    tourId: Joi.string().custom(objectId),
    attractionId: Joi.string().custom(objectId),
  }),
};

const reportReview = {
  params: Joi.object().keys({
    reviewId: Joi.string().custom(objectId).required(),
    tourId: Joi.string().custom(objectId),
    attractionId: Joi.string().custom(objectId),
  }),
  body: Joi.object().keys({
    reason: Joi.string().required().valid('spam', 'abuse', 'off_topic', 'false_information', 'other'),
    details: Joi.string().trim().max(1000).allow(''),
  }),
};

const listReports = {
  query: Joi.object().keys({
    status: Joi.string().valid('pending', 'resolved', 'dismissed'),
    reason: Joi.string().valid('spam', 'abuse', 'off_topic', 'false_information', 'other'),
    review: Joi.string().custom(objectId),
    reporter: Joi.string().custom(objectId),
    limit: Joi.number().integer().min(1).max(100),
    page: Joi.number().integer().min(1),
  }),
};

const resolveReport = {
  params: Joi.object().keys({
    reportId: Joi.string().custom(objectId).required(),
  }),
  body: Joi.object().keys({
    status: Joi.string().required().valid('resolved', 'dismissed'),
    action: Joi.string().valid('hide', 'restore', 'none'),
    resolution: Joi.string().trim().max(1000).allow(''),
  }),
};

const setReviewStatus = {
  params: Joi.object().keys({
    reviewId: Joi.string().custom(objectId).required(),
    tourId: Joi.string().custom(objectId),
    attractionId: Joi.string().custom(objectId),
  }),
  body: Joi.object().keys({
    status: Joi.string().required().valid('published', 'hidden'),
    reason: Joi.string().trim().max(500).allow(''),
  }),
};

module.exports = {
  createReview,
  getReviews,
  getReview,
  updateReview,
  deleteReview,
  reportReview,
  listReports,
  resolveReport,
  setReviewStatus,
};
