const express = require('express');
const auth = require('../../middlewares/auth');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const { paymentValidation } = require('../../validations');
const { paymentController } = require('../../controllers');

const router = express.Router();

router.get('/ledger', auth('managePayments'), validate(paymentValidation.ledger), paymentController.listLedger);

router
  .route('/')
  .post(
    auth(),
    idempotencyRequestLimiter,
    idempotency,
    validate(paymentValidation.createPayment),
    paymentController.createPayment
  )
  .get(auth(), validate(paymentValidation.listPayments), paymentController.listPayments);

router.get('/:paymentId/refunds', auth(), validate(paymentValidation.listRefunds), paymentController.listRefunds);
router.post(
  '/:paymentId/refunds',
  auth('managePayments'),
  idempotencyRequestLimiter,
  idempotency,
  validate(paymentValidation.createRefund),
  paymentController.createRefund
);
router.post(
  '/:paymentId/refund',
  auth('managePayments'),
  idempotencyRequestLimiter,
  idempotency,
  validate(paymentValidation.createRefund),
  paymentController.createRefund
);
router.post(
  '/:paymentId/capture',
  auth('managePayments'),
  validate(paymentValidation.paymentAction),
  paymentController.capturePayment
);
router.post('/:paymentId/sync', auth(), validate(paymentValidation.paymentAction), paymentController.syncPayment);
router.post('/:paymentId/cancel', auth(), validate(paymentValidation.paymentAction), paymentController.cancelPayment);
router.get('/:paymentId', auth(), validate(paymentValidation.getPayment), paymentController.getPayment);

module.exports = router;
