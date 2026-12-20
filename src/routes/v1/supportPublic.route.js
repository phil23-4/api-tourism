const express = require('express');
const optionalAuth = require('../../middlewares/optionalAuth');
const validate = require('../../middlewares/validate');
const { supportIntakeLimiter, publicAccessLimiter } = require('../../middlewares/rateLimiter');
const supportPublicValidation = require('../../validations/supportPublic.validation');
const supportPublicController = require('../../controllers/supportPublic.controller');

const router = express.Router();

router.post(
  '/tickets',
  supportIntakeLimiter,
  optionalAuth,
  validate(supportPublicValidation.createTicket),
  supportPublicController.create
);
router.get(
  '/tickets/:ticketId',
  publicAccessLimiter,
  optionalAuth,
  validate(supportPublicValidation.requesterTicket),
  supportPublicController.get
);
router.post(
  '/tickets/:ticketId/messages',
  publicAccessLimiter,
  optionalAuth,
  validate(supportPublicValidation.replyToTicket),
  supportPublicController.reply
);

module.exports = router;
