const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const { singleCsvFile } = require('../../utils/multer');
const reconciliationValidation = require('../../validations/reconciliation.validation');
const reconciliationController = require('../../controllers/reconciliation.controller');

const router = express.Router();
const uploadCsv = singleCsvFile('file');

router.post(
  '/imports/csv',
  auth(),
  authorize('reconciliation.manage'),
  expensiveOperationLimiter,
  uploadCsv,
  idempotencyRequestLimiter,
  idempotency,
  validate(reconciliationValidation.importCsvReport),
  reconciliationController.importCsvReport
);
router.post(
  '/imports',
  auth(),
  authorize('reconciliation.manage'),
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(reconciliationValidation.importReport),
  reconciliationController.importReport
);
router.get(
  '/reports',
  auth(),
  authorize('reconciliation.read'),
  validate(reconciliationValidation.listReports),
  reconciliationController.listReports
);
router.get(
  '/reports/:reportId',
  auth(),
  authorize('reconciliation.read'),
  validate(reconciliationValidation.reportId),
  reconciliationController.getReport
);
router.post(
  '/runs',
  auth(),
  authorize('reconciliation.manage'),
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(reconciliationValidation.runReconciliation),
  reconciliationController.run
);
router.get(
  '/runs',
  auth(),
  authorize('reconciliation.read'),
  validate(reconciliationValidation.listRuns),
  reconciliationController.listRuns
);
router.get(
  '/runs/:runId',
  auth(),
  authorize('reconciliation.read'),
  validate(reconciliationValidation.runId),
  reconciliationController.getRun
);
router.get(
  '/exceptions',
  auth(),
  authorize('reconciliation.read'),
  validate(reconciliationValidation.listExceptions),
  reconciliationController.listExceptions
);
router.get(
  '/exceptions/:exceptionId',
  auth(),
  authorize('reconciliation.read'),
  validate(reconciliationValidation.exceptionId),
  reconciliationController.getException
);
router.post(
  '/exceptions/:exceptionId/resolve',
  auth(),
  authorize('reconciliation.manage'),
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(reconciliationValidation.resolveException),
  reconciliationController.resolveException
);

module.exports = router;
