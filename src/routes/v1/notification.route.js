const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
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
router.get('/unsubscribe', validate(notificationValidation.unsubscribe), notificationController.unsubscribe);

module.exports = router;
