const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const idempotency = require('../../middlewares/idempotency');
const supportReadValidation = require('../../validations/supportRead.validation');
const supportWriteValidation = require('../../validations/supportWrite.validation');
const supportReadController = require('../../controllers/supportRead.controller');
const supportWriteController = require('../../controllers/supportWrite.controller');

const router = express.Router();

router.get('/', auth(), authorize('support.read'), validate(supportReadValidation.listTickets), supportReadController.list);

router.get(
  '/:ticketId',
  auth(),
  authorize('support.read'),
  validate(supportReadValidation.getTicket),
  supportReadController.get
);

router.post(
  '/:ticketId/reply',
  auth(),
  authorize('support.reply'),
  idempotency,
  validate(supportWriteValidation.replyToTicket),
  supportWriteController.reply
);

module.exports = router;
