/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const holdExpiryJob = require('../src/services/bookingHoldExpiry.service');

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    const outcome = await holdExpiryJob.run();
    if (!outcome.acquired) {
      console.log('Another booking hold expiry run is active; skipping');
      return;
    }
    console.log(`Expired booking holds: ${JSON.stringify(outcome.result)}`);
    if (outcome.result.failed > 0) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Booking hold expiry failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
