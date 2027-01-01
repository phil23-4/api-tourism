const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { tourValidation, geoValidation, searchValidation } = require('../../validations');
const { tourController } = require('../../controllers');
const reviewRoute = require('./review.route');
const { multipleFiles } = require('../../utils/multer');
const parseJsonFields = require('../../middlewares/parseJsonFields');
const uploadFiles = require('../../middlewares/upload');
const { uploadLimiter } = require('../../middlewares/rateLimiter');

const router = express.Router({ mergeParams: true });

router.use('/reviews', reviewRoute);
router.use('/:tourId/reviews', reviewRoute);

const {
  aliasTopTours,
  createTour,
  getTours,
  getTour,
  getTourBySlug,
  updateTour,
  deleteTour,
  getToursWithin,
  getTourDistances,
  tourMonthlyPlan,
  tourStats,
  getSimilarTours,
} = tourController;

router.get('/top-5', aliasTopTours, getTours);
router.get('/tour-stats', tourStats);
router.get('/monthly-plan/:year', validate(tourValidation.monthlyPlan), tourMonthlyPlan);

router
  .route('/')
  .get(validate(tourValidation.getTours), getTours)
  .post(
    auth('manageTours'),
    uploadLimiter,
    multipleFiles('tourism/tours', [
      { name: 'mainImage', maxCount: 1 },
      { name: 'images', maxCount: 3 },
    ]),
    parseJsonFields(['location', 'locations', 'startDates', 'guides', 'mainImage', 'images']),
    validate(tourValidation.createTour),
    uploadFiles(),
    createTour
  );
router
  .route('/:tourId')
  .get(validate(tourValidation.getTour), getTour)
  .patch(
    auth('manageTours'),
    uploadLimiter,
    multipleFiles('tourism/tours', [
      { name: 'mainImage', maxCount: 1 },
      { name: 'images', maxCount: 3 },
    ]),
    parseJsonFields(['location', 'locations', 'startDates', 'guides', 'mainImage', 'images']),
    validate(tourValidation.updateTour),
    uploadFiles(),
    updateTour
  )
  .delete(auth('manageTours'), validate(tourValidation.deleteTour), deleteTour);

router.get('/tour/:slug', validate(tourValidation.getTourBySlug), getTourBySlug);
router.get('/slug/:slug', validate(tourValidation.getTourBySlug), getTourBySlug);
router.get('/:tourId/similar', validate(searchValidation.similarTours), getSimilarTours);
router.route('/tours-within/:distance/center/:latLng/unit/:unit').get(validate(geoValidation.within), getToursWithin);
router.route('/distances/:latLng/unit/:unit').get(validate(geoValidation.distances), getTourDistances);

module.exports = router;
