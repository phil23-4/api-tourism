const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const webhookAdminValidation = require('../../validations/webhookAdmin.validation');
const webhookAdminController = require('../../controllers/webhookAdmin.controller');

const router = express.Router();

router.get(
  '/',
  auth(),
  authorize('webhooks.read'),
  validate(webhookAdminValidation.listWebhookEvents),
  webhookAdminController.list
);

router.get(
  '/:webhookEventId',
  auth(),
  authorize('webhooks.read'),
  validate(webhookAdminValidation.getWebhookEvent),
  webhookAdminController.get
);

module.exports = router;
