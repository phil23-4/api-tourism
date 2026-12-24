const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const notificationAdminValidation = require('../../validations/notificationAdmin.validation');
const notificationAdminController = require('../../controllers/notificationAdmin.controller');

const router = express.Router();

router.get(
  '/',
  auth(),
  authorize('notifications.read'),
  validate(notificationAdminValidation.listNotifications),
  notificationAdminController.list
);

router.get(
  '/:notificationId',
  auth(),
  authorize('notifications.read'),
  validate(notificationAdminValidation.getNotification),
  notificationAdminController.get
);

router.post(
  '/:notificationId/retry',
  auth(),
  authorize('notifications.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(notificationAdminValidation.retryNotification),
  notificationAdminController.retry
);

module.exports = router;
