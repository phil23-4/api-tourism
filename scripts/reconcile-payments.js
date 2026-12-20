/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const paymentService = require('../src/services/payment.service');
const giftCardPurchaseService = require('../src/services/giftCardPurchase.service');
const { withLock } = require('../src/utils/jobLock');
const { recordJobSuccess, recordJobFailure } = require('../src/utils/jobHeartbeat');

const JOB_NAME = 'reconcile-payments';

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });

  try {
    const outcome = await withLock(JOB_NAME, 15 * 60 * 1000, async () => {
      const giftCardOrders = await giftCardPurchaseService.reconcilePendingOrders();
      const stats = { ...(await paymentService.reconcilePayments()), giftCardOrders };
      await recordJobSuccess(JOB_NAME);
      return stats;
    });

    if (!outcome.acquired) {
      console.log('Another payment reconciliation run is active; skipping');
      return;
    }
    console.log(`Payment reconciliation complete: ${JSON.stringify(outcome.result)}`);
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
