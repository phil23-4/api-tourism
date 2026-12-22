const express = require('express');
const auth = require('../../middlewares/auth');
const authorize = require('../../middlewares/authorize');
const validate = require('../../middlewares/validate');
const { expensiveOperationLimiter } = require('../../middlewares/rateLimiter');
const analyticsValidation = require('../../validations/analytics.validation');
const analyticsController = require('../../controllers/analytics.controller');
const reportingController = require('../../controllers/reporting.controller');

const router = express.Router();

router.use(auth(), authorize('analytics.read'));
router.use(expensiveOperationLimiter);

router.get('/revenue', validate(analyticsValidation.revenue), analyticsController.revenue);
router.get('/top-tours', validate(analyticsValidation.topTours), analyticsController.topTours);
router.get('/top-destinations', validate(analyticsValidation.topDestinations), analyticsController.topDestinations);
router.get('/conversion', validate(analyticsValidation.conversion), analyticsController.conversion);
router.get('/cancellations', validate(analyticsValidation.cancellations), analyticsController.cancellations);
router.get('/guide-earnings', validate(analyticsValidation.guideEarnings), analyticsController.guideEarnings);
router.get('/ledger-summary', reportingController.ledgerSummary);

module.exports = router;
