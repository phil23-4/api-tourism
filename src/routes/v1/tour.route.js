const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { tourValidation } = require('../../validations');
const { tourController } = require('../../controllers');
const reviewRoute = require('./review.route');
const { multipleFiles } = require('../../utils/multer');
const parseJsonFields = require('../../middlewares/parseJsonFields');
const uploadFiles = require('../../middlewares/upload');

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
} = tourController;

router.use('/top-5', aliasTopTours, getTours);
router.use('/tour-stats', tourStats);
router.use('/monthly-plan/:year', tourMonthlyPlan);

router
  .route('/')
  .get(validate(tourValidation.getTours), getTours)
  .post(
    auth('manageTours'),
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
router.route('/tours-within/:distance/center/:latLng/unit/:unit').get(getToursWithin);
router.route('/distances/:latLng/unit/:unit').get(getTourDistances);

module.exports = router;
