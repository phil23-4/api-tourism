const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter, idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const bulkOperationValidation = require('../../validations/bulkOperation.validation');
const bulkOperationController = require('../../controllers/bulkOperation.controller');

const router = express.Router();

router
  .route('/')
  .get(
    auth(),
    authorize('operations.read'),
    validate(bulkOperationValidation.listBulkOperations),
    bulkOperationController.list
  )
  .post(
    auth(),
    authorize('operations.create'),
    expensiveOperationLimiter,
    idempotencyRequestLimiter,
    idempotency,
    validate(bulkOperationValidation.createBulkOperation),
    bulkOperationController.create
  );

router.get('/actions', auth(), authorize('operations.read'), bulkOperationController.getActions);

router.get(
  '/:operationId',
  auth(),
  authorize('operations.read'),
  validate(bulkOperationValidation.bulkOperationAction),
  bulkOperationController.get
);

router.post(
  '/:operationId/retry',
  auth(),
  authorize('operations.create'),
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(bulkOperationValidation.retryBulkOperation),
  bulkOperationController.retry
);

router.post(
  '/:operationId/cancel',
  auth(),
  authorize('operations.cancel'),
  expensiveOperationLimiter,
  idempotencyRequestLimiter,
  idempotency,
  validate(bulkOperationValidation.cancelBulkOperation),
  bulkOperationController.cancel
);

module.exports = router;
