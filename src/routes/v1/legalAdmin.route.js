const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const legalValidation = require('../../validations/legal.validation');
const legalAdminController = require('../../controllers/legalAdmin.controller');

const router = express.Router();

router.use(auth());

router.get(
  '/documents',
  authorize('legal.read'),
  validate(legalValidation.listAdminDocuments),
  legalAdminController.listDocuments
);
router.post(
  '/documents',
  authorize('legal.publish'),
  idempotencyRequestLimiter,
  idempotency,
  validate(legalValidation.createDocument),
  legalAdminController.createDocument
);
router.get(
  '/documents/:documentId',
  authorize('legal.read'),
  validate(legalValidation.documentIdParams),
  legalAdminController.getDocument
);
router.patch(
  '/documents/:documentId',
  authorize('legal.publish'),
  idempotencyRequestLimiter,
  idempotency,
  validate(legalValidation.updateDocument),
  legalAdminController.updateDocument
);
router.post(
  '/documents/:documentId/publish',
  authorize('legal.publish'),
  idempotencyRequestLimiter,
  idempotency,
  validate(legalValidation.publishDocument),
  legalAdminController.publishDocument
);
router.post(
  '/documents/:documentId/retire',
  authorize('legal.publish'),
  idempotencyRequestLimiter,
  idempotency,
  validate(legalValidation.retireDocument),
  legalAdminController.retireDocument
);
router.get('/settings', authorize('legal.read'), legalAdminController.getSettings);
router.put(
  '/settings',
  authorize('legal.publish'),
  idempotencyRequestLimiter,
  idempotency,
  validate(legalValidation.updateSettings),
  legalAdminController.updateSettings
);

module.exports = router;
