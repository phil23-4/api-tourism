const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const giftCardOrderAdminValidation = require('../../validations/giftCardOrderAdmin.validation');
const giftCardOrderAdminController = require('../../controllers/giftCardOrderAdmin.controller');

const router = express.Router();

router.use(auth(), authorize('giftcards.manage'));

router.get(
  '/exceptions',
  validate(giftCardOrderAdminValidation.listExceptions),
  giftCardOrderAdminController.listExceptions
);
router.post(
  '/exceptions/:exceptionId/resolve',
  validate(giftCardOrderAdminValidation.resolveException),
  giftCardOrderAdminController.resolveException
);

module.exports = router;
