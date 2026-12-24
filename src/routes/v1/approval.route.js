const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const idempotency = require('../../middlewares/idempotency');
const { idempotencyRequestLimiter } = require('../../middlewares/rateLimiter');
const validate = require('../../middlewares/validate');
const approvalValidation = require('../../validations/approval.validation');
const approvalController = require('../../controllers/approval.controller');

const router = express.Router();

router.get('/', auth(), authorize('approvals.read'), validate(approvalValidation.listApprovals), approvalController.list);

router.get(
  '/:approvalId',
  auth(),
  authorize('approvals.read'),
  validate(approvalValidation.getApproval),
  approvalController.get
);

router.post(
  '/:approvalId/approve',
  auth(),
  authorize('approvals.decide'),
  idempotencyRequestLimiter,
  idempotency,
  validate(approvalValidation.decideApproval),
  approvalController.approve
);

router.post(
  '/:approvalId/reject',
  auth(),
  authorize('approvals.decide'),
  idempotencyRequestLimiter,
  idempotency,
  validate(approvalValidation.decideApproval),
  approvalController.reject
);

module.exports = router;
