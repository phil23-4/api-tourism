/* eslint-disable no-console */
require('dotenv').config();
const mongoose = require('mongoose');
const slugify = require('slugify');
const config = require('../src/config/config');
const { Attraction, Destination, Tour, User } = require('../src/models');
const { destinations, attractions, tours } = require('./data/zimbabwe');

const args = process.argv.slice(2);
const allowTest = args.includes('--allow-test');
const allowProduction = args.includes('--allow-production');
const dbName = (() => {
  try {
    return new URL(config.mongoose.url).pathname.replace(/^\//, '');
  } catch (error) {
    return '';
  }
})();

const upsert = (Model, filter, update) => {
  const query = Model.findOneAndUpdate(
    filter,
    { $set: update },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
  );
  // Include soft-deleted seed records so re-running revives rather than duplicates.
  query.setOptions({ includeDeleted: true });
  return query;
};

const slug = (value) => slugify(value, { lower: true, strict: true });

const run = async () => {
  if (dbName.endsWith('_test') && !allowTest) {
    throw new Error('Refusing to seed a test database. Pass --allow-test if this is intentional.');
  }
  if (config.env === 'production' && !allowProduction) {
    throw new Error('Refusing to seed production. Pass --allow-production if this is intentional.');
  }

  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  console.log(`Seeding MongoDB database "${dbName}" on ${new URL(config.mongoose.url).host}`);

  await Promise.all([Destination.init(), Attraction.init(), Tour.init()]);

  let admin = null;
  if (process.env.SEED_ADMIN_EMAIL) {
    admin = await User.findOne({ email: process.env.SEED_ADMIN_EMAIL }).select('+active');
  }
  if (!admin) {
    admin = await User.findOne({ role: 'admin' }).select('+active');
  }
  if (admin) console.log(`Using admin ${admin.email} as createdBy`);
  else console.log('No admin found; seed content will have createdBy=null');

  const auditDefaults = {
    deletedAt: null,
    deletedBy: null,
    deletionBatchId: null,
    deletionParent: null,
    deletionReason: null,
    restoredAt: null,
    restoredBy: null,
    purgedAt: null,
  };
  if (admin) auditDefaults.createdBy = admin._id;

  const destinationMap = new Map();
  await destinations.reduce(
    (promise, destination) =>
      promise.then(async () => {
        const doc = await upsert(
          Destination,
          { name: destination.name },
          {
            ...destination,
            slug: slug(destination.name),
            ...auditDefaults,
          }
        );
        destinationMap.set(destination.name, doc);
      }),
    Promise.resolve()
  );
  console.log(`Destinations: ${destinationMap.size}`);

  const attractionMap = new Map();
  await attractions.reduce(
    (promise, attraction) =>
      promise.then(async () => {
        const destination = destinationMap.get(attraction.destination);
        if (!destination) throw new Error(`Unknown destination for attraction: ${attraction.destination}`);
        const { destination: destinationName, ...fields } = attraction;
        const doc = await upsert(
          Attraction,
          { attractionName: attraction.attractionName },
          {
            ...fields,
            destination: destination._id,
            slug: slug(attraction.attractionName),
            images: attraction.mainImage ? [attraction.mainImage] : [],
            ...auditDefaults,
          }
        );
        attractionMap.set(attraction.attractionName, doc);
      }),
    Promise.resolve()
  );
  console.log(`Attractions: ${attractionMap.size}`);

  let tourCount = 0;
  await tours.reduce(
    (promise, tour) =>
      promise.then(async () => {
        const attraction = attractionMap.get(tour.attraction);
        if (!attraction) throw new Error(`Unknown attraction for tour: ${tour.attraction}`);
        const { attraction: attractionName, startDates, ...fields } = tour;
        const startDatesAsDates = startDates.map((date) => new Date(`${date}T09:00:00.000Z`));
        const locations = (tour.locations || []).map((location) => ({ ...location }));
        await upsert(
          Tour,
          { name: tour.name },
          {
            ...fields,
            attraction: attraction._id,
            slug: slug(tour.name),
            startDates: startDatesAsDates,
            locations,
            images: tour.mainImage ? [tour.mainImage] : [],
            secretTour: false,
            ...auditDefaults,
          }
        );
        tourCount += 1;
      }),
    Promise.resolve()
  );
  console.log(`Tours: ${tourCount}`);

  const counts = await Promise.all([
    Destination.countDocuments({ deletedAt: null }),
    Attraction.countDocuments({ deletedAt: null }),
    Tour.countDocuments({ deletedAt: null }),
  ]);
  console.log(`Seed complete. Active records: destinations=${counts[0]}, attractions=${counts[1]}, tours=${counts[2]}`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
