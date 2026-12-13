/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const notificationService = require('../src/services/notification.service');
const { recordJobFailure, recordJobSuccess } = require('../src/utils/jobHeartbeat');

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    const result = await notificationService.enqueueDueBookingNotifications();
    await recordJobSuccess('notifications:schedule');
    console.log(`Scheduled notifications: ${JSON.stringify(result)}`);
  } catch (error) {
    await recordJobFailure('notifications:schedule', error);
    throw error;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  logger.error('Notification scheduler failed', { stack: error.stack });
  process.exit(1);
});
