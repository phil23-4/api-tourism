const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const promoCodeValidation = require('../../validations/promoCode.validation');
const promoCodeController = require('../../controllers/promoCode.controller');

const router = express.Router();

router.get(
  '/',
  auth(),
  authorize('promotions.manage'),
  validate(promoCodeValidation.listPromoCodes),
  promoCodeController.list
);
router.post(
  '/',
  auth(),
  authorize('promotions.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(promoCodeValidation.createPromoCode),
  promoCodeController.create
);
router.get(
  '/:promoCodeId',
  auth(),
  authorize('promotions.manage'),
  validate(promoCodeValidation.promoCodeId),
  promoCodeController.get
);
router.patch(
  '/:promoCodeId',
  auth(),
  authorize('promotions.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(promoCodeValidation.updatePromoCode),
  promoCodeController.update
);
router.post(
  '/:promoCodeId/deactivate',
  auth(),
  authorize('promotions.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(promoCodeValidation.promoCodeId),
  promoCodeController.deactivate
);

module.exports = router;
