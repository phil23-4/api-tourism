const express = require('express');
const validate = require('../../middlewares/validate');
const apiClientAuth = require('../../middlewares/apiClientAuth');
const { partnerLimiter } = require('../../middlewares/rateLimiter');
const apiClientValidation = require('../../validations/apiClient.validation');
const apiClientController = require('../../controllers/apiClient.controller');
const tourValidation = require('../../validations/tour.validation');
const attractionValidation = require('../../validations/attraction.validation');
const destinationValidation = require('../../validations/destination.validation');
const guideValidation = require('../../validations/guide.validation');
const tourController = require('../../controllers/tour.controller');
const attractionController = require('../../controllers/attraction.controller');
const destinationController = require('../../controllers/destination.controller');
const guideController = require('../../controllers/guide.controller');

const router = express.Router();

router.get('/me', partnerLimiter, apiClientAuth(), apiClientController.me);
router.get(
  '/me/usage',
  partnerLimiter,
  apiClientAuth('usage:read'),
  validate(apiClientValidation.partnerUsage),
  apiClientController.myUsage
);

router.get(
  '/tours',
  partnerLimiter,
  apiClientAuth('catalog:read'),
  validate(tourValidation.getTours),
  tourController.getTours
);
router.get(
  '/tours/:tourId',
  partnerLimiter,
  apiClientAuth('catalog:read'),
  validate(tourValidation.getTour),
  tourController.getTour
);
router.get(
  '/attractions',
  partnerLimiter,
  apiClientAuth('catalog:read'),
  validate(attractionValidation.getAttractions),
  attractionController.getAttractions
);
router.get(
  '/attractions/:attractionId',
  partnerLimiter,
  apiClientAuth('catalog:read'),
  validate(attractionValidation.getAttraction),
  attractionController.getAttraction
);
router.get(
  '/destinations',
  partnerLimiter,
  apiClientAuth('catalog:read'),
  validate(destinationValidation.getDestinations),
  destinationController.getDestinations
);
router.get(
  '/destinations/:destinationId',
  partnerLimiter,
  apiClientAuth('catalog:read'),
  validate(destinationValidation.getDestination),
  destinationController.getDestination
);
router.get(
  '/guides',
  partnerLimiter,
  apiClientAuth('guides:read'),
  validate(guideValidation.listPublic),
  guideController.list
);

module.exports = router;
