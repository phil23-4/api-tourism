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
const deletionBatchRoute = require('./deletionBatch.route');
const notificationAdminRoute = require('./notificationAdmin.route');
const webhookAdminRoute = require('./webhookAdmin.route');
const jobsRoute = require('./jobs.route');
const supportReadRoute = require('./supportRead.route');
const analyticsRoute = require('./analytics.route');
const notificationTemplateRoute = require('./notificationTemplate.route');
const announcementRoute = require('./announcement.route');
const mediaRoute = require('./media.route');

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
router.use('/deletion-batches', deletionBatchRoute);
router.use('/notification-outbox', notificationAdminRoute);
router.use('/webhooks', webhookAdminRoute);
router.use('/jobs', jobsRoute);
router.use('/support-tickets', supportReadRoute);
router.use('/analytics', analyticsRoute);
router.use('/notification-templates', notificationTemplateRoute);
router.use('/announcements', announcementRoute);
router.use('/media', mediaRoute);

module.exports = router;
