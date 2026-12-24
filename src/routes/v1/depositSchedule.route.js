const express = require('express');
const auth = require('../../middlewares/auth');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const depositScheduleValidation = require('../../validations/depositSchedule.validation');
const depositScheduleController = require('../../controllers/depositSchedule.controller');

const router = express.Router();

router.get('/', auth('managePayments'), validate(depositScheduleValidation.listSchedules), depositScheduleController.list);
router.post(
  '/',
  auth('managePayments'),
  idempotencyRequestLimiter,
  idempotency,
  validate(depositScheduleValidation.createSchedule),
  depositScheduleController.create
);
router.get(
  '/:scheduleId',
  auth('managePayments'),
  validate(depositScheduleValidation.scheduleId),
  depositScheduleController.get
);

module.exports = router;
