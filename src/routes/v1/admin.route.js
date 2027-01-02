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
const promoCodeRoute = require('./promoCode.route');
const giftCardRoute = require('./giftCard.route');
const giftCardOrderAdminRoute = require('./giftCardOrderAdmin.route');
const depositScheduleRoute = require('./depositSchedule.route');
const reconciliationRoute = require('./reconciliation.route');
const invoiceRoute = require('./invoice.route');
const accountingRoute = require('./accounting.route');
const reportRoute = require('./report.route');
const reportViewRoute = require('./reportView.route');
const guideAdminRoute = require('./guideAdmin.route');
const apiClientRoute = require('./apiClient.route');
const outboundWebhookRoute = require('./outboundWebhook.route');
const privacyAdminRoute = require('./privacyAdmin.route');
const legalAdminRoute = require('./legalAdmin.route');

const router = express.Router();

router.get('/summary', auth('manageUsers'), adminController.getSummary);
router.get('/overview', auth(), adminController.getOverview);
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
router.use('/promo-codes', promoCodeRoute);
router.use('/gift-cards', giftCardRoute);
router.use('/gift-card-orders', giftCardOrderAdminRoute);
router.use('/deposit-schedules', depositScheduleRoute);
router.use('/reconciliation', reconciliationRoute);
router.use('/invoices', invoiceRoute);
router.use('/accounting', accountingRoute);
router.use('/reports', reportRoute);
router.use('/report-views', reportViewRoute);
router.use('/guides', guideAdminRoute);
router.use('/api-clients', apiClientRoute);
router.use('/outbound-webhooks', outboundWebhookRoute);
router.use('/privacy', privacyAdminRoute);
router.use('/legal', legalAdminRoute);

module.exports = router;
