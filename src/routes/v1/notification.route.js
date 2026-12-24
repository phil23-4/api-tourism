const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { publicAccessLimiter } = require('../../middlewares/rateLimiter');
const { notificationValidation } = require('../../validations');
const { notificationController } = require('../../controllers');

const router = express.Router();

router.get('/preferences', auth(), notificationController.getPreferences);
router.patch(
  '/preferences',
  auth(),
  validate(notificationValidation.updatePreferences),
  notificationController.updatePreferences
);
router.get(
  '/unsubscribe',
  publicAccessLimiter,
  validate(notificationValidation.unsubscribe),
  notificationController.unsubscribeConfirmation
);
router.post(
  '/unsubscribe',
  publicAccessLimiter,
  validate(notificationValidation.unsubscribeConfirm),
  notificationController.unsubscribe
);

module.exports = router;
