const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const { payoutAccountValidation } = require('../../validations');
const { payoutAccountController } = require('../../controllers');

const router = express.Router();

router.post(
  '/onboarding',
  auth(),
  validate(payoutAccountValidation.startOnboarding),
  payoutAccountController.startOnboarding
);
router.get('/me', auth(), payoutAccountController.getMyAccount);
router.get(
  '/',
  auth('managePayments'),
  validate(payoutAccountValidation.listAccounts),
  payoutAccountController.listAccounts
);
router.get('/:accountId', auth(), validate(payoutAccountValidation.getAccount), payoutAccountController.getAccount);
router.post(
  '/:accountId/onboarding-link',
  auth(),
  validate(payoutAccountValidation.getAccount),
  payoutAccountController.createOnboardingLink
);
router.post('/:accountId/sync', auth(), validate(payoutAccountValidation.getAccount), payoutAccountController.syncAccount);

module.exports = router;
