const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { destinationValidation, geoValidation } = require('../../validations');
const { destinationController } = require('../../controllers');
const { singleFile } = require('../../utils/multer');
const parseJsonFields = require('../../middlewares/parseJsonFields');
const uploadFiles = require('../../middlewares/upload');
const { uploadLimiter } = require('../../middlewares/rateLimiter');
const { TRANSFORMATIONS } = require('../../services/upload.service');

const router = express.Router();

const {
  createDestination,
  getDestinations,
  getDestination,
  updateDestination,
  deleteDestination,
  getDestinationsWithin,
  getDestinationDistances,
} = destinationController;

router
  .route('/')
  .post(
    auth('manageDestinations'),
    uploadLimiter,
    singleFile('tourism/destinations', 'cover'),
    parseJsonFields(['location', 'keywords']),
    validate(destinationValidation.createDestination),
    uploadFiles({ transformation: TRANSFORMATIONS.cover }),
    createDestination
  )
  .get(validate(destinationValidation.getDestinations), getDestinations);

router
  .route('/:destinationId')
  .get(validate(destinationValidation.getDestination), getDestination)
  .patch(
    auth('manageDestinations'),
    uploadLimiter,
    singleFile('tourism/destinations', 'cover'),
    parseJsonFields(['location', 'keywords']),
    validate(destinationValidation.updateDestination),
    uploadFiles({ transformation: TRANSFORMATIONS.cover }),
    updateDestination
  )
  .delete(auth('manageDestinations'), validate(destinationValidation.deleteDestination), deleteDestination);

router
  .route('/destinations-within/:distance/center/:latLng/unit/:unit')
  .get(validate(geoValidation.within), getDestinationsWithin);

router.route('/distances/:latLng/unit/:unit').get(validate(geoValidation.distances), getDestinationDistances);
module.exports = router;
