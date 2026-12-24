/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const notificationService = require('../src/services/notification.service');
const { recordJobFailure, recordJobRun } = require('../src/utils/jobHeartbeat');

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    const result = await notificationService.processPending(config.notifications.batchSize);
    await recordJobRun('notifications:send', {
      checked: result.processed,
      succeeded: result.sent + result.skipped,
      failed: result.failed,
      stale: result.retry,
      summary: result,
    });
    if (result.failed > 0) process.exitCode = 1;
    console.log(`Notifications: ${JSON.stringify(result)}`);
  } catch (error) {
    await recordJobFailure('notifications:send', error);
    throw error;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  logger.error('Notification worker failed', { stack: error.stack });
  process.exit(1);
});
