const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const parseJsonFields = require('../../middlewares/parseJsonFields');
const { singleFile } = require('../../utils/multer');
const { uploadLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const mediaValidation = require('../../validations/media.validation');
const mediaController = require('../../controllers/media.controller');

const router = express.Router();

router.get('/', auth(), authorize('media.read'), validate(mediaValidation.listAssets), mediaController.list);
router.post(
  '/',
  auth(),
  authorize('media.manage'),
  uploadLimiter,
  singleFile('tourism/media', 'file'),
  parseJsonFields(['tags']),
  validate(mediaValidation.uploadAsset),
  mediaController.upload
);
router.post(
  '/cleanup',
  auth(),
  authorize('media.cleanup'),
  idempotencyRequestLimiter,
  idempotency,
  validate(mediaValidation.cleanup),
  mediaController.cleanup
);
router.get('/:assetId', auth(), authorize('media.read'), validate(mediaValidation.assetId), mediaController.get);
router.patch(
  '/:assetId',
  auth(),
  authorize('media.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(mediaValidation.updateAsset),
  mediaController.update
);
router.post(
  '/:assetId/attach',
  auth(),
  authorize('media.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(mediaValidation.attachAsset),
  mediaController.attach
);
router.delete(
  '/:assetId/references/:referenceId',
  auth(),
  authorize('media.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(mediaValidation.detachAsset),
  mediaController.detach
);
router.delete(
  '/:assetId',
  auth(),
  authorize('media.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(mediaValidation.assetId),
  mediaController.remove
);

module.exports = router;
