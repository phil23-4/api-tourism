const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const reportingValidation = require('../../validations/reporting.validation');
const reportingController = require('../../controllers/reporting.controller');

const router = express.Router();

router.use(auth(), authorize('analytics.read'));

router.get('/', validate(reportingValidation.listViews), reportingController.listViews);
router.post(
  '/',
  idempotencyRequestLimiter,
  idempotency,
  expensiveOperationLimiter,
  validate(reportingValidation.createView),
  reportingController.createView
);
router.get(
  '/:viewId/run',
  expensiveOperationLimiter,
  validate(reportingValidation.reportViewId),
  reportingController.runView
);
router.get('/:viewId', validate(reportingValidation.reportViewId), reportingController.getView);
router.patch(
  '/:viewId',
  idempotencyRequestLimiter,
  idempotency,
  expensiveOperationLimiter,
  validate(reportingValidation.updateView),
  reportingController.updateView
);
router.delete(
  '/:viewId',
  expensiveOperationLimiter,
  validate(reportingValidation.reportViewId),
  reportingController.deleteView
);

module.exports = router;
