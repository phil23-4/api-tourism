const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const { privacyLimiter, expensiveOperationLimiter } = require('../../middlewares/rateLimiter');
const privacyValidation = require('../../validations/privacy.validation');
const privacyController = require('../../controllers/privacy.controller');

const router = express.Router();

router.use(auth());

router.get(
  '/requests',
  authorize('privacy.read'),
  privacyLimiter,
  validate(privacyValidation.listRequests),
  privacyController.adminListRequests
);
router.get(
  '/requests/:requestId',
  authorize('privacy.read'),
  privacyLimiter,
  validate(privacyValidation.requestIdParams),
  privacyController.adminGetRequest
);
router.post(
  '/requests/:requestId/decision',
  authorize('privacy.manage'),
  expensiveOperationLimiter,
  validate(privacyValidation.decideRequest),
  privacyController.adminDecideRequest
);

module.exports = router;
