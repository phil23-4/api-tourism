const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const giftCardValidation = require('../../validations/giftCard.validation');
const giftCardController = require('../../controllers/giftCard.controller');

const router = express.Router();

router.get('/', auth(), authorize('giftcards.manage'), validate(giftCardValidation.listGiftCards), giftCardController.list);
router.post(
  '/',
  auth(),
  authorize('giftcards.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(giftCardValidation.issueGiftCard),
  giftCardController.create
);
router.get(
  '/:giftCardId',
  auth(),
  authorize('giftcards.manage'),
  validate(giftCardValidation.giftCardId),
  giftCardController.get
);
router.patch(
  '/:giftCardId',
  auth(),
  authorize('giftcards.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(giftCardValidation.updateGiftCard),
  giftCardController.update
);
router.post(
  '/:giftCardId/void',
  auth(),
  authorize('giftcards.manage'),
  idempotencyRequestLimiter,
  idempotency,
  validate(giftCardValidation.voidGiftCard),
  giftCardController.voidGiftCard
);

module.exports = router;
