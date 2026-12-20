const express = require('express');
const validate = require('../../middlewares/validate');
const { giftCardPurchaseLimiter, giftCardBalanceLimiter, publicAccessLimiter } = require('../../middlewares/rateLimiter');
const giftCardPublicValidation = require('../../validations/giftCardPublic.validation');
const giftCardPublicController = require('../../controllers/giftCardPublic.controller');

const router = express.Router();

router.get('/products', giftCardPublicController.products);
router.post(
  '/orders',
  giftCardPurchaseLimiter,
  validate(giftCardPublicValidation.createOrder),
  giftCardPublicController.createOrder
);
router.get(
  '/orders/:orderId',
  publicAccessLimiter,
  validate(giftCardPublicValidation.order),
  giftCardPublicController.getOrder
);
router.post(
  '/balance',
  giftCardBalanceLimiter,
  validate(giftCardPublicValidation.balance),
  giftCardPublicController.balance
);

module.exports = router;
