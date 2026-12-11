/**
 * @fileoverview Routes for attraction-related endpoints
 * @module routes/v1/attraction
 * @requires express
 * @requires ../../middlewares/auth
 * @requires ../../middlewares/validate
 * @requires ../../validations
 * @requires ../../controllers
 * @requires ./review.route
 * @requires ./tour.route
 * @requires ../../utils/multer
 */

/**
 * Express router to mount attraction related functions on.
 * @type {object}
 * @const
 * @namespace attractionRouter
 */
const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { attractionValidation, geoValidation } = require('../../validations');
const { attractionController } = require('../../controllers');
const reviewRoute = require('./review.route');
const tourRoute = require('./tour.route');
const { multipleFiles } = require('../../utils/multer');
const parseJsonFields = require('../../middlewares/parseJsonFields');
const uploadFiles = require('../../middlewares/upload');
const { uploadLimiter } = require('../../middlewares/rateLimiter');

const router = express.Router();

router.use('/reviews', reviewRoute);
router.use('/:attractionId/review', reviewRoute);
router.use('/:attractionId/reviews', reviewRoute);
router.use('/tours', tourRoute);
router.use('/:attractionId/tours', tourRoute);

const {
  aliasTopAttractions,
  createAttraction,
  getAttractions,
  getAttraction,
  getAttractionBySlug,
  updateAttraction,
  deleteAttraction,
  getAttractionsWithin,
  getAttractionDistances,
  attractionStats,
  getAttractionCategories,
} = attractionController;

router.get('/top-5', aliasTopAttractions, getAttractions);
router.get('/attraction-stats', attractionStats);

/**
 * @api {get} /v1/attractions/categories Get all attraction categories
 * @apiDescription Get a list of all unique attraction categories
 * @apiPermission public
 * @apiParam none
 * @apiSuccess {String[]} categories List of unique attraction categories
 */
router.route('/categories').get(getAttractionCategories);

router
  .route('/')
  .post(
    auth('manageAttractions'),
    uploadLimiter,
    multipleFiles('tourism/attractions', [
      { name: 'mainImage', maxCount: 1 },
      { name: 'images', maxCount: 3 },
      { name: 'highlightImages', maxCount: 5 },
    ]),
    parseJsonFields(['location', 'highlightSpots', 'mainImage', 'images']),
    validate(attractionValidation.createAttraction),
    uploadFiles(),
    createAttraction
  )
  .get(validate(attractionValidation.getAttractions), getAttractions);

router
  .route('/:attractionId')
  .get(validate(attractionValidation.getAttraction), getAttraction)
  .patch(
    auth('manageAttractions'),
    uploadLimiter,
    multipleFiles('tourism/attractions', [
      { name: 'mainImage', maxCount: 1 },
      { name: 'images', maxCount: 3 },
      { name: 'highlightImages', maxCount: 5 },
    ]),
    parseJsonFields(['location', 'highlightSpots', 'mainImage', 'images']),
    validate(attractionValidation.updateAttraction),
    uploadFiles(),
    updateAttraction
  )
  .delete(auth('manageAttractions'), validate(attractionValidation.deleteAttraction), deleteAttraction);

router.get('/attraction/:slug', validate(attractionValidation.getAttraction), getAttractionBySlug);
router.get('/slug/:slug', validate(attractionValidation.getAttraction), getAttractionBySlug);
router
  .route('/attractions-within/:distance/center/:latLng/unit/:unit')
  .get(validate(geoValidation.within), getAttractionsWithin);
router.route('/distances/:latLng/unit/:unit').get(validate(geoValidation.distances), getAttractionDistances);
module.exports = router;
