/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { Booking, Payment, Refund } = require('../src/models');

const rebuild = async () => {
  const [pendingByPayment, allocatedByBooking] = await Promise.all([
    Refund.aggregate([{ $match: { status: 'pending' } }, { $group: { _id: '$payment', total: { $sum: '$amountMinor' } } }]),
    Refund.aggregate([
      { $match: { status: { $in: ['pending', 'succeeded'] } } },
      { $group: { _id: '$booking', total: { $sum: '$amountMinor' } } },
    ]),
  ]);

  await Payment.updateMany({}, { $set: { reservedRefundMinor: 0 } });
  if (pendingByPayment.length) {
    await Payment.bulkWrite(
      pendingByPayment.map((entry) => ({
        updateOne: { filter: { _id: entry._id }, update: { $set: { reservedRefundMinor: entry.total } } },
      }))
    );
  }

  await Booking.updateMany({}, { $set: { refundAllocatedMinor: 0 } });
  if (allocatedByBooking.length) {
    await Booking.bulkWrite(
      allocatedByBooking.map((entry) => ({
        updateOne: { filter: { _id: entry._id }, update: { $set: { refundAllocatedMinor: entry.total } } },
      }))
    );
  }

  console.log(`Payment refund reservations rebuilt: ${pendingByPayment.length}`);
  console.log(`Booking refund allocations rebuilt: ${allocatedByBooking.length}`);
};

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    await rebuild();
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  run().catch(async (error) => {
    logger.error('Refund allocation backfill failed', { stack: error.stack });
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = { rebuild };
