/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const paymentService = require('../src/services/payment.service');
const giftCardPurchaseService = require('../src/services/giftCardPurchase.service');
const { withLock } = require('../src/utils/jobLock');
const { recordJobRun, recordJobFailure } = require('../src/utils/jobHeartbeat');

const JOB_NAME = 'reconcile-payments';

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });

  try {
    const outcome = await withLock(JOB_NAME, 15 * 60 * 1000, async () => {
      const giftCardOrders = await giftCardPurchaseService.reconcilePendingOrders();
      const paymentStats = await paymentService.reconcilePayments();
      const stats = { ...paymentStats, giftCardOrders };
      const counts = {
        checked: (paymentStats.checked || 0) + (giftCardOrders.checked || 0),
        succeeded: (paymentStats.succeeded || 0) + (giftCardOrders.succeeded || 0),
        failed: (paymentStats.failed || 0) + (giftCardOrders.failed || 0),
        stale: (paymentStats.stale || 0) + (giftCardOrders.stale || 0),
      };
      await recordJobRun(JOB_NAME, { ...counts, summary: stats });
      return { ...stats, itemCounts: counts };
    });

    if (!outcome.acquired) {
      console.log('Another payment reconciliation run is active; skipping');
      return;
    }
    console.log(`Payment reconciliation complete: ${JSON.stringify(outcome.result)}`);
    if (outcome.result.itemCounts && outcome.result.itemCounts.failed > 0) {
      process.exitCode = 1;
    }
  } catch (error) {
    await recordJobFailure(JOB_NAME, error).catch(() => {});
    throw error;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Payment reconciliation failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
