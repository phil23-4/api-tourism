const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter } = require('../../middlewares/rateLimiter');
const reportingValidation = require('../../validations/reporting.validation');
const reportingController = require('../../controllers/reporting.controller');

const router = express.Router();

router.use(auth(), authorize('analytics.read'));

router.get('/', reportingController.listReports);
router.get(
  '/:reportKey/run',
  expensiveOperationLimiter,
  validate(reportingValidation.runReport),
  reportingController.runReport
);

module.exports = router;
