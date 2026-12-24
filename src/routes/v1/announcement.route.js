const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const announcementValidation = require('../../validations/announcement.validation');
const announcementController = require('../../controllers/announcement.controller');

const router = express.Router();
const canManage = [auth(), authorize('announcements.manage')];

router.get('/', ...canManage, validate(announcementValidation.listAnnouncements), announcementController.list);
router.post(
  '/',
  ...canManage,
  idempotencyRequestLimiter,
  idempotency,
  validate(announcementValidation.createAnnouncement),
  announcementController.create
);
router.get('/:announcementId', ...canManage, validate(announcementValidation.announcementId), announcementController.get);
router.patch(
  '/:announcementId',
  ...canManage,
  idempotencyRequestLimiter,
  idempotency,
  validate(announcementValidation.updateAnnouncement),
  announcementController.update
);
router.get(
  '/:announcementId/preview',
  ...canManage,
  validate(announcementValidation.announcementId),
  announcementController.preview
);
router.post(
  '/:announcementId/send',
  ...canManage,
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(announcementValidation.sendAnnouncement),
  announcementController.send
);
router.post(
  '/:announcementId/cancel',
  ...canManage,
  idempotencyRequestLimiter,
  idempotency,
  validate(announcementValidation.announcementId),
  announcementController.cancel
);

module.exports = router;
