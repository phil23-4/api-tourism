/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const { Attraction, Destination, Tour, User } = require('../src/models');

const run = async () => {
  const userId = process.argv[2] || process.env.CREATED_BY_USER_ID;
  if (!userId || !mongoose.isValidObjectId(userId)) {
    throw new Error('Usage: node scripts/backfill-created-by.js <adminUserId>');
  }

  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  const user = await User.findById(userId).select('+active');
  if (!user) throw new Error('Admin user not found');

  const filter = { $or: [{ createdBy: null }, { createdBy: { $exists: false } }] };
  const [attractions, tours, destinations] = await Promise.all([
    Attraction.updateMany(filter, { $set: { createdBy: user._id } }),
    Tour.updateMany(filter, { $set: { createdBy: user._id } }),
    Destination.updateMany(filter, { $set: { createdBy: user._id } }),
  ]);

  console.log(
    `Backfilled createdBy=${user._id}: attractions=${attractions.modifiedCount}, tours=${tours.modifiedCount}, destinations=${destinations.modifiedCount}`
  );
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
