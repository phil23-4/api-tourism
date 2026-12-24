const express = require('express');
const auth = require('../../middlewares/auth');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const userInvoiceValidation = require('../../validations/userInvoice.validation');
const userInvoiceController = require('../../controllers/userInvoice.controller');

const router = express.Router();

router.use(auth());

router.get('/', validate(userInvoiceValidation.listInvoices), userInvoiceController.list);
router.post(
  '/:invoiceId/share-links',
  idempotencyRequestLimiter,
  idempotency,
  validate(userInvoiceValidation.createShareLink),
  userInvoiceController.createShareLink
);
router.get('/:invoiceId/share-links', validate(userInvoiceValidation.invoiceId), userInvoiceController.listShareLinks);
router.delete(
  '/:invoiceId/share-links/:shareId',
  validate(userInvoiceValidation.shareLink),
  userInvoiceController.revokeShareLink
);
router.get('/:invoiceId', validate(userInvoiceValidation.invoiceId), userInvoiceController.get);

module.exports = router;
