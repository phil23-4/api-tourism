/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const { Review, User } = require('../src/models');

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });

  const users = await User.find({}).setOptions({ includeDeleted: true }).select('username');
  const usernames = new Map(users.map((user) => [user._id.toString(), user.username]));

  const reviews = await Review.find({
    $or: [{ authorSnapshot: { $exists: false } }, { 'authorSnapshot.username': { $exists: false } }],
  })
    .setOptions({ includeDeleted: true })
    .select('user');

  await Promise.all(
    reviews
      .filter((review) => usernames.has(review.user.toString()))
      .map((review) =>
        Review.updateOne({ _id: review._id }, { $set: { 'authorSnapshot.username': usernames.get(review.user.toString()) } })
      )
  );

  console.log(`Backfilled author snapshots for ${reviews.length} review candidates`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
