const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { privacyLimiter, expensiveOperationLimiter } = require('../../middlewares/rateLimiter');
const privacyValidation = require('../../validations/privacy.validation');
const privacyController = require('../../controllers/privacy.controller');

const router = express.Router();

router.use(auth());

router.get('/consents', privacyLimiter, privacyController.listConsents);
router.put('/consents/:purpose', privacyLimiter, validate(privacyValidation.setConsent), privacyController.setConsent);
router.post(
  '/access-requests',
  expensiveOperationLimiter,
  validate(privacyValidation.createAccessRequest),
  privacyController.createAccessRequest
);
router.post(
  '/erasure-requests',
  expensiveOperationLimiter,
  validate(privacyValidation.createErasureRequest),
  privacyController.createErasureRequest
);
router.get('/requests', privacyLimiter, validate(privacyValidation.listRequests), privacyController.listRequests);
router.get(
  '/requests/:requestId',
  privacyLimiter,
  validate(privacyValidation.requestIdParams),
  privacyController.getRequest
);
router.post(
  '/requests/:requestId/cancel',
  privacyLimiter,
  validate(privacyValidation.requestIdParams),
  privacyController.cancelRequest
);

module.exports = router;
