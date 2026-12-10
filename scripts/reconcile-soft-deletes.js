/* eslint-disable no-param-reassign */
/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const { Attraction, Destination, Profile, Review, Tour, User } = require('../src/models');
const softDeleteService = require('../src/services/softDelete.service');

const remove = async (type, docs, stats) => {
  await docs.reduce(
    (promise, doc) =>
      promise.then(async () => {
        await softDeleteService.deleteResource({
          type,
          id: doc._id,
          actor: null,
          reason: 'Reconciled orphaned child of a soft-deleted parent',
          requestId: 'cli:reconcile-soft-deletes',
        });
        stats[type] = (stats[type] || 0) + 1;
      }),
    Promise.resolve()
  );
};

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  const stats = {};

  const deletedDestinations = await Destination.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  await deletedDestinations.reduce(
    (promise, destination) =>
      promise.then(async () => {
        const attractions = await Attraction.find({ destination: destination._id, deletedAt: null });
        await remove('attraction', attractions, stats);
      }),
    Promise.resolve()
  );

  const deletedAttractions = await Attraction.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  await deletedAttractions.reduce(
    (promise, attraction) =>
      promise.then(async () => {
        const tours = await Tour.find({ attraction: attraction._id, deletedAt: null });
        const reviews = await Review.find({ attraction: attraction._id, deletedAt: null });
        await remove('tour', tours, stats);
        await remove('review', reviews, stats);
      }),
    Promise.resolve()
  );

  const deletedTours = await Tour.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  await deletedTours.reduce(
    (promise, tour) =>
      promise.then(async () => {
        const reviews = await Review.find({ tour: tour._id, deletedAt: null });
        await remove('review', reviews, stats);
      }),
    Promise.resolve()
  );

  const deletedUsers = await User.find({ deletedAt: { $ne: null } }).setOptions({ includeDeleted: true });
  await deletedUsers.reduce(
    (promise, user) =>
      promise.then(async () => {
        const profiles = await Profile.find({ user: user._id, deletedAt: null });
        await remove('profile', profiles, stats);
      }),
    Promise.resolve()
  );

  console.log(`Reconciliation complete: ${JSON.stringify(stats)}`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
