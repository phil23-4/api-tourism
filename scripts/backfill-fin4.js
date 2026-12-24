/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { Booking, GiftCard, PayoutAvailability } = require('../src/models');

const rebuild = async ({ dryRun = false } = {}) => {
  const missingVersions = await GiftCard.countDocuments({ version: { $exists: false } });
  const missingBookingFields = await Booking.countDocuments({
    $or: [{ giftCardRefundDueMinor: { $exists: false } }, { giftCardRefundedMinor: { $exists: false } }],
  });

  if (!dryRun) {
    await GiftCard.updateMany({ version: { $exists: false } }, { $set: { version: 0 } });
    await Booking.updateMany({ giftCardRefundDueMinor: { $exists: false } }, { $set: { giftCardRefundDueMinor: 0 } });
    await Booking.updateMany({ giftCardRefundedMinor: { $exists: false } }, { $set: { giftCardRefundedMinor: 0 } });
    await Promise.all(
      ['USD', 'ZiG'].map((currency) =>
        PayoutAvailability.updateOne({ currency }, { $setOnInsert: { currency } }, { upsert: true })
      )
    );
  }

  console.log(`Gift cards needing a version default: ${missingVersions}`);
  console.log(`Bookings needing gift-card refund field defaults: ${missingBookingFields}`);
  console.log(`${dryRun ? '[dry-run] ' : ''}Payout availability locks ensured for USD and ZiG`);
  return { missingVersions, missingBookingFields, dryRun };
};

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    await rebuild({ dryRun: process.argv.includes('--dry-run') });
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  run().catch(async (error) => {
    logger.error('FIN-4 backfill failed', { stack: error.stack });
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = { rebuild };
