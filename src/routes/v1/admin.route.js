const express = require('express');
const auth = require('../../middlewares/auth');
const validate = require('../../middlewares/validate');
const adminValidation = require('../../validations/admin.validation');
const adminController = require('../../controllers/admin.controller');
const bulkOperationRoute = require('./bulkOperation.route');
const approvalRoute = require('./approval.route');
const exportRoute = require('./export.route');
const roleRoute = require('./role.route');
const securityRoute = require('./security.route');

const router = express.Router();

router.get('/summary', auth('manageUsers'), adminController.getSummary);
router.get(
  '/notifications',
  auth('manageUsers'),
  validate(adminValidation.getNotifications),
  adminController.getNotifications
);

router.use('/bulk-operations', bulkOperationRoute);
router.use('/approvals', approvalRoute);
router.use('/exports', exportRoute);
router.use('/roles', roleRoute);
router.use('/security', securityRoute);

module.exports = router;
