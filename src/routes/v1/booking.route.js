const express = require('express');
const auth = require('../../middlewares/auth');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const { bookingValidation, giftCardValidation, depositScheduleValidation } = require('../../validations');
const { bookingController, giftCardController, depositScheduleController } = require('../../controllers');

const router = express.Router();

router.get('/availability/:tourId', validate(bookingValidation.availability), bookingController.getAvailability);

router
  .route('/')
  .post(
    auth(),
    idempotencyRequestLimiter,
    idempotency,
    validate(bookingValidation.createBooking),
    bookingController.createBooking
  )
  .get(auth(), validate(bookingValidation.listBookings), bookingController.listBookings);

router.post(
  '/:bookingId/confirm',
  auth('manageBookings'),
  validate(bookingValidation.bookingAction),
  bookingController.confirmBooking
);
router.post(
  '/:bookingId/complete',
  auth('manageBookings'),
  validate(bookingValidation.bookingAction),
  bookingController.completeBooking
);
router.post(
  '/:bookingId/no-show',
  auth('manageBookings'),
  validate(bookingValidation.bookingAction),
  bookingController.markNoShow
);

router.post('/:bookingId/cancel', auth(), validate(bookingValidation.cancelBooking), bookingController.cancelBooking);

router.post(
  '/:bookingId/gift-cards',
  auth(),
  idempotencyRequestLimiter,
  idempotency,
  validate(giftCardValidation.redeemGiftCard),
  giftCardController.redeem
);
router.get(
  '/:bookingId/payment-schedule',
  auth(),
  validate(depositScheduleValidation.bookingId),
  depositScheduleController.getForBooking
);
router.post(
  '/:bookingId/payment-schedule',
  auth(),
  idempotencyRequestLimiter,
  idempotency,
  validate(depositScheduleValidation.createForBooking),
  depositScheduleController.createForBooking
);

router.get('/:bookingId', auth(), validate(bookingValidation.getBooking), bookingController.getBooking);

module.exports = router;
