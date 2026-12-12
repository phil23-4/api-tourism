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
    const expired = await bookingService.expireHolds();
    console.log(`Expired booking holds: ${expired}`);
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Booking hold expiry failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
