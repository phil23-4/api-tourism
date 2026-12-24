const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const exportValidation = require('../../validations/export.validation');
const financialIntegrityValidation = require('../../validations/financialIntegrity.validation');
const accountingController = require('../../controllers/accounting.controller');

const router = express.Router();

router.get(
  '/integrity',
  auth(),
  authorize('accounting.read'),
  expensiveOperationLimiter,
  validate(financialIntegrityValidation.report),
  accountingController.integrity
);
router.get('/exporters', auth(), authorize('accounting.read'), accountingController.exporters);
router.get(
  '/exports',
  auth(),
  authorize('accounting.read'),
  validate(exportValidation.listExports),
  accountingController.list
);
router.post(
  '/exports',
  auth(),
  authorize('accounting.export'),
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(exportValidation.createExport),
  accountingController.create
);
router.get(
  '/exports/:exportId',
  auth(),
  authorize('accounting.read'),
  validate(exportValidation.getExport),
  accountingController.get
);
router.get(
  '/exports/:exportId/download',
  auth(),
  authorize('accounting.export'),
  expensiveOperationLimiter,
  validate(exportValidation.getExport),
  accountingController.download
);

module.exports = router;
