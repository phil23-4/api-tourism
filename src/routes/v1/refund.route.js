const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { paymentValidation } = require('../../validations');
const { paymentController } = require('../../controllers');

const router = express.Router();

router.post(
  '/:refundId/complete',
  auth('managePayments'),
  validate(paymentValidation.completeRefund),
  paymentController.completeRefund
);

module.exports = router;
