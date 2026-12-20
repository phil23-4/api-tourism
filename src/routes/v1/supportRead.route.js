const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const supportReadValidation = require('../../validations/supportRead.validation');
const supportReadController = require('../../controllers/supportRead.controller');

const router = express.Router();

router.get('/', auth(), authorize('support.read'), validate(supportReadValidation.listTickets), supportReadController.list);

router.get(
  '/:ticketId',
  auth(),
  authorize('support.read'),
  validate(supportReadValidation.getTicket),
  supportReadController.get
);

module.exports = router;
