const express = require('express');
const auth = require('../../middlewares/auth');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const { payoutValidation } = require('../../validations');
const { payoutController } = require('../../controllers');

const router = express.Router();

router
  .route('/')
  .post(
    auth('managePayments'),
    idempotencyRequestLimiter,
    idempotency,
    validate(payoutValidation.createPayout),
    payoutController.createPayout
  )
  .get(auth(), validate(payoutValidation.listPayouts), payoutController.listPayouts);

router.post('/:payoutId/mark-paid', auth('managePayments'), validate(payoutValidation.markPaid), payoutController.markPaid);
router.post('/:payoutId/fail', auth('managePayments'), validate(payoutValidation.failPayout), payoutController.failPayout);
router.get('/:payoutId', auth(), validate(payoutValidation.getPayout), payoutController.getPayout);

module.exports = router;
