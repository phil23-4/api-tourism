const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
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

router.post(
  '/:webhookEventId/replay',
  auth(),
  authorize('webhooks.replay'),
  idempotencyRequestLimiter,
  idempotency,
  validate(webhookAdminValidation.replayWebhookEvent),
  webhookAdminController.replay
);

module.exports = router;
