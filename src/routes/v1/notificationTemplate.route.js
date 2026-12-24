const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const notificationTemplateValidation = require('../../validations/notificationTemplate.validation');
const notificationTemplateController = require('../../controllers/notificationTemplate.controller');

const router = express.Router();

router.get(
  '/',
  auth(),
  authorize('templates.read'),
  validate(notificationTemplateValidation.listTemplates),
  notificationTemplateController.list
);
router.post(
  '/',
  auth(),
  authorize('templates.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(notificationTemplateValidation.createTemplate),
  notificationTemplateController.create
);
router.get(
  '/:templateId',
  auth(),
  authorize('templates.read'),
  validate(notificationTemplateValidation.templateId),
  notificationTemplateController.get
);
router.patch(
  '/:templateId',
  auth(),
  authorize('templates.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(notificationTemplateValidation.updateTemplate),
  notificationTemplateController.update
);
router.post(
  '/:templateId/publish',
  auth(),
  authorize('templates.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(notificationTemplateValidation.templateId),
  notificationTemplateController.publish
);
router.post(
  '/:templateId/archive',
  auth(),
  authorize('templates.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(notificationTemplateValidation.templateId),
  notificationTemplateController.archive
);
router.post(
  '/:templateId/preview',
  auth(),
  authorize('templates.read'),
  validate(notificationTemplateValidation.previewTemplate),
  notificationTemplateController.preview
);
router.post(
  '/:templateId/resend',
  auth(),
  authorize('templates.manage'),
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(notificationTemplateValidation.resendTemplate),
  notificationTemplateController.resend
);

module.exports = router;
