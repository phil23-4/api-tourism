const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const invoiceValidation = require('../../validations/invoice.validation');
const invoiceController = require('../../controllers/invoice.controller');

const router = express.Router();

router.get('/', auth(), authorize('invoices.read'), validate(invoiceValidation.listInvoices), invoiceController.list);
router.post(
  '/',
  auth(),
  authorize('invoices.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(invoiceValidation.issueInvoice),
  invoiceController.issue
);
router.get('/:invoiceId', auth(), authorize('invoices.read'), validate(invoiceValidation.invoiceId), invoiceController.get);
router.post(
  '/:invoiceId/void',
  auth(),
  authorize('invoices.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(invoiceValidation.voidInvoice),
  invoiceController.voidInvoice
);
router.post(
  '/:invoiceId/credit-notes',
  auth(),
  authorize('invoices.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(invoiceValidation.issueCreditNote),
  invoiceController.issueCreditNote
);

module.exports = router;
