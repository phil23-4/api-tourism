/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const bookingService = require('../src/services/booking.service');

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    const report = await bookingService.checkCapacityInvariants();
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    return report;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Booking capacity invariant check failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
