const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const securityValidation = require('../../validations/security.validation');
const securityController = require('../../controllers/security.controller');

const router = express.Router();

router.get('/policy', auth(), authorize('security.read'), securityController.getPolicy);
router.patch(
  '/policy',
  auth(),
  authorize('security.manage'),
  validate(securityValidation.updatePolicy),
  securityController.updatePolicy
);
router.post(
  '/audit-exports',
  auth(),
  authorize('audit.export'),
  validate(securityValidation.createAuditExport),
  securityController.createAuditExport
);

module.exports = router;
