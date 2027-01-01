const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const outboundWebhookValidation = require('../../validations/outboundWebhook.validation');
const outboundWebhookController = require('../../controllers/outboundWebhook.controller');

const router = express.Router();

router.use(auth());

router.get(
  '/',
  authorize('webhooks.outbound.read'),
  validate(outboundWebhookValidation.list),
  outboundWebhookController.list
);
router.post(
  '/',
  authorize('webhooks.outbound.manage'),
  validate(outboundWebhookValidation.create),
  outboundWebhookController.create
);
router.get(
  '/deliveries',
  authorize('webhooks.outbound.read'),
  validate(outboundWebhookValidation.listDeliveries),
  outboundWebhookController.listDeliveries
);
router.get(
  '/deliveries/:deliveryId',
  authorize('webhooks.outbound.read'),
  validate(outboundWebhookValidation.deliveryId),
  outboundWebhookController.getDelivery
);
router.post(
  '/deliveries/:deliveryId/retry',
  authorize('webhooks.outbound.manage'),
  validate(outboundWebhookValidation.retryDelivery),
  outboundWebhookController.retryDelivery
);
router.get(
  '/:webhookId',
  authorize('webhooks.outbound.read'),
  validate(outboundWebhookValidation.webhookId),
  outboundWebhookController.getOne
);
router.patch(
  '/:webhookId',
  authorize('webhooks.outbound.manage'),
  validate(outboundWebhookValidation.update),
  outboundWebhookController.update
);
router.post(
  '/:webhookId/rotate-secret',
  authorize('webhooks.outbound.manage'),
  validate(outboundWebhookValidation.rotateSecret),
  outboundWebhookController.rotateSecret
);
router.delete(
  '/:webhookId',
  authorize('webhooks.outbound.manage'),
  validate(outboundWebhookValidation.deleteWebhook),
  outboundWebhookController.remove
);

module.exports = router;
