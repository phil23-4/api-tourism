const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const exportValidation = require('../../validations/export.validation');
const exportController = require('../../controllers/export.controller');

const router = express.Router();

router
  .route('/')
  .get(auth(), authorize('exports.read'), validate(exportValidation.listExports), exportController.list)
  .post(
    auth(),
    authorize('exports.create'),
    expensiveOperationLimiter,
    idempotencyRequestLimiter,
    idempotency,
    validate(exportValidation.createExport),
    exportController.create
  );

router.get('/exporters', auth(), authorize('exports.read'), exportController.listExporters);

router.get('/:exportId', auth(), authorize('exports.read'), validate(exportValidation.getExport), exportController.get);

router.get(
  '/:exportId/download',
  auth(),
  authorize('exports.download'),
  expensiveOperationLimiter,
  validate(exportValidation.getExport),
  exportController.download
);

module.exports = router;
