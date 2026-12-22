/* eslint-disable no-console */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const slugify = require('slugify');
const config = require('../src/config/config');
const { Attraction, Destination, Profile, Review, Tour, User } = require('../src/models');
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

const DEFAULT_SEED_PASSWORD = 'ExploreZim2027!';
const configuredSeedPassword = process.env.SEED_USER_PASSWORD;
const seedUsers = [
  {
    email: 'admin@zimbabwetourism.co.zw',
    username: 'Tendai Moyo',
    role: 'admin',
    age: 38,
    phone: '+263 77 100 1001',
    workPhone: '+263 24 270 0001',
    x: 'https://x.com/zimbabwetourism',
    linkedin: 'https://www.linkedin.com/company/zimbabwetourism',
    emergencyName: 'Rudo Moyo',
    emergencyRelationship: 'Sister',
    emergencyPhone: '+263 77 100 1002',
  },
  {
    email: 'rudo.guide@zimbabwetourism.co.zw',
    username: 'Rudo Ndlovu',
    role: 'leadGuide',
    age: 34,
    phone: '+263 77 210 2001',
    workPhone: '+263 24 270 0101',
    x: 'https://x.com/rudo_guides',
    linkedin: 'https://www.linkedin.com/in/rudo-ndlovu',
    emergencyName: 'Thabo Ndlovu',
    emergencyRelationship: 'Brother',
    emergencyPhone: '+263 77 210 2002',
  },
  {
    email: 'farai.guide@zimbabwetourism.co.zw',
    username: 'Farai Chikore',
    role: 'guide',
    age: 31,
    phone: '+263 77 310 3001',
    workPhone: '+263 24 270 0102',
    x: 'https://x.com/farai_inthewild',
    linkedin: 'https://www.linkedin.com/in/farai-chikore',
    emergencyName: 'Nyasha Chikore',
    emergencyRelationship: 'Partner',
    emergencyPhone: '+263 77 310 3002',
  },
  {
    email: 'nomsa.guide@zimbabwetourism.co.zw',
    username: 'Nomsa Dube',
    role: 'guide',
    age: 29,
    phone: '+263 77 410 4001',
    workPhone: '+263 24 270 0103',
    x: 'https://x.com/nomsa_trails',
    linkedin: 'https://www.linkedin.com/in/nomsa-dube',
    emergencyName: 'Sipho Dube',
    emergencyRelationship: 'Father',
    emergencyPhone: '+263 77 410 4002',
  },
  {
    email: 'tariro.mupfumi@example.com',
    username: 'Tariro Mupfumi',
    role: 'user',
    age: 27,
    phone: '+263 77 510 5001',
    workPhone: '+263 24 270 0201',
    x: 'https://x.com/tariro_travels',
    linkedin: 'https://www.linkedin.com/in/tariro-mupfumi',
    emergencyName: 'Chipo Mupfumi',
    emergencyRelationship: 'Mother',
    emergencyPhone: '+263 77 510 5002',
  },
  {
    email: 'kudzai.sibanda@example.com',
    username: 'Kudzai Sibanda',
    role: 'user',
    age: 33,
    phone: '+263 77 610 6001',
    workPhone: '+263 24 270 0202',
    x: 'https://x.com/kudzai_outdoors',
    linkedin: 'https://www.linkedin.com/in/kudzai-sibanda',
    emergencyName: 'Nomsa Sibanda',
    emergencyRelationship: 'Sister',
    emergencyPhone: '+263 77 610 6002',
  },
  {
    email: 'nyasha.banda@example.com',
    username: 'Nyasha Banda',
    role: 'user',
    age: 30,
    phone: '+263 77 710 7001',
    workPhone: '+263 24 270 0203',
    x: 'https://x.com/nyasha_banda',
    linkedin: 'https://www.linkedin.com/in/nyasha-banda',
    emergencyName: 'Tafadzwa Banda',
    emergencyRelationship: 'Brother',
    emergencyPhone: '+263 77 710 7002',
  },
  {
    email: 'thabo.ncube@example.com',
    username: 'Thabo Ncube',
    role: 'user',
    age: 36,
    phone: '+263 77 810 8001',
    workPhone: '+263 24 270 0204',
    x: 'https://x.com/thabo_ncube',
    linkedin: 'https://www.linkedin.com/in/thabo-ncube',
    emergencyName: 'Lindiwe Ncube',
    emergencyRelationship: 'Partner',
    emergencyPhone: '+263 77 810 8002',
  },
  {
    email: 'chipo.marufu@example.com',
    username: 'Chipo Marufu',
    role: 'user',
    age: 25,
    phone: '+263 77 910 9001',
    workPhone: '+263 24 270 0205',
    x: 'https://x.com/chipo_marufu',
    linkedin: 'https://www.linkedin.com/in/chipo-marufu',
    emergencyName: 'Tendai Marufu',
    emergencyRelationship: 'Father',
    emergencyPhone: '+263 77 910 9002',
  },
  {
    email: 'simba.mutasa@example.com',
    username: 'Simba Mutasa',
    role: 'user',
    age: 41,
    phone: '+263 77 110 1101',
    workPhone: '+263 24 270 0206',
    x: 'https://x.com/simba_mutasa',
    linkedin: 'https://www.linkedin.com/in/simba-mutasa',
    emergencyName: 'Rutendo Mutasa',
    emergencyRelationship: 'Spouse',
    emergencyPhone: '+263 77 110 1102',
  },
];

const upsert = (Model, filter, update) => {
  const query = Model.findOneAndUpdate(filter, update, {
    upsert: true,
    new: true,
    setDefaultsOnInsert: true,
    runValidators: true,
  });
  query.setOptions({ includeDeleted: true });
  return query;
};

const slug = (value) => slugify(value, { lower: true, strict: true });
const imageUrl = (value) =>
  `https://ui-avatars.com/api/?name=${encodeURIComponent(value)}&background=1f6f5c&color=ffffff&size=256`;

const softDefaults = {
  deletedAt: null,
  deletedBy: null,
  deletionBatchId: null,
  deletionParent: null,
  deletionReason: null,
  restoredAt: null,
  restoredBy: null,
  purgedAt: null,
};

const assertSeededFields = async () => {
  const schemaModels = { User, Profile, Destination, Attraction, Tour, Review };
  const ignore = new Set(['_id', '__v']);
  await Promise.all(
    Object.entries(schemaModels).map(async ([name, Model]) => {
      const docs = await Model.collection.find({}).toArray();
      const paths = [...new Set(Object.keys(Model.schema.paths).map((path) => path.split('.')[0]))].filter(
        (path) => !ignore.has(path) && !(name === 'Review' && (path === 'tour' || path === 'attraction'))
      );
      const missing = Object.fromEntries(
        paths
          .map((path) => [path, docs.filter((doc) => !Object.prototype.hasOwnProperty.call(doc, path)).length])
          .filter(([, count]) => count > 0)
      );
      if (Object.keys(missing).length) {
        throw new Error(`${name} has missing fields: ${JSON.stringify(missing)}`);
      }
    })
  );
  console.log('Field audit passed: all schema keys are present (optional soft-delete/audit fields are null).');
};

const run = async () => {
  if (dbName.endsWith('_test') && !allowTest) {
    throw new Error('Refusing to seed a test database. Pass --allow-test if this is intentional.');
  }
  if (config.env === 'production' && !allowProduction) {
    throw new Error('Refusing to seed production. Pass --allow-production if this is intentional.');
  }
  if (config.env === 'production') {
    if (!configuredSeedPassword || configuredSeedPassword === DEFAULT_SEED_PASSWORD) {
      throw new Error(
        'Refusing to seed production with the default demo password. Set SEED_USER_PASSWORD to a unique value.'
      );
    }
    if (configuredSeedPassword.length < 12) {
      throw new Error('SEED_USER_PASSWORD must be at least 12 characters when seeding production.');
    }
  }
  const demoPassword = configuredSeedPassword || DEFAULT_SEED_PASSWORD;

  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  console.log(`Seeding MongoDB database "${dbName}" on ${new URL(config.mongoose.url).host}`);

  await Promise.all([User.init(), Profile.init(), Destination.init(), Attraction.init(), Tour.init(), Review.init()]);

  let requestedAdmin = null;
  if (process.env.SEED_ADMIN_EMAIL) {
    requestedAdmin = await User.findOne({ email: process.env.SEED_ADMIN_EMAIL }).select('+active');
  }

  const passwordHash = await bcrypt.hash(demoPassword, 8);
  const userMap = new Map();
  let owner = requestedAdmin;

  await seedUsers.reduce(
    (promise, user, index) =>
      promise.then(async () => {
        const doc = await upsert(
          User,
          { email: user.email },
          {
            $set: {
              username: user.username,
              email: user.email,
              password: passwordHash,
              passwordChangedAt: new Date('2026-01-15T08:00:00.000Z'),
              role: user.role,
              isEmailVerified: true,
              active: true,
              ...softDefaults,
              createdBy: owner ? owner._id : null,
            },
          }
        );
        if (index === 0 && !owner) owner = doc;
        userMap.set(user.email, doc);
      }),
    Promise.resolve()
  );
  if (!owner) owner = userMap.get(seedUsers[0].email);
  console.log(`Users: ${userMap.size} (owner: ${owner.email})`);

  const profileMap = new Map();
  await seedUsers.reduce(
    (promise, user) =>
      promise.then(async () => {
        const [firstName, ...rest] = user.username.split(' ');
        const lastName = rest.join(' ');
        const profile = await upsert(
          Profile,
          { user: userMap.get(user.email)._id },
          {
            $set: {
              personal_info: { firstName, lastName, age: user.age },
              photo: {
                url: imageUrl(user.username),
                publicId: `tourism/seed/profiles/${slug(user.username)}`,
              },
              contact_details: {
                phone: { mobile: user.phone, work: user.workPhone },
                email: { personal: user.email, work: `team@zimbabwetourism.co.zw` },
                social_media: { x: user.x, linkedin: user.linkedin },
              },
              emergency_contacts: [
                {
                  name: user.emergencyName,
                  relationship: user.emergencyRelationship,
                  phone: user.emergencyPhone,
                  notes: 'Primary emergency contact for the seeded demo account.',
                },
              ],
              profile_status: true,
              user: userMap.get(user.email)._id,
              ...softDefaults,
              createdBy: owner._id,
            },
          }
        );
        profileMap.set(user.email, profile);
        await User.updateOne({ _id: userMap.get(user.email)._id }, { $set: { profile: profile._id } });
      }),
    Promise.resolve()
  );
  console.log(`Profiles: ${profileMap.size}`);

  const guideIds = seedUsers
    .filter((user) => ['guide', 'leadGuide'].includes(user.role))
    .map((user) => userMap.get(user.email)._id);

  const destinationMap = new Map();
  await destinations.reduce(
    (promise, destination) =>
      promise.then(async () => {
        const destinationSlug = slug(destination.name);
        const cover = {
          ...(destination.cover || {}),
          url: destination.cover && destination.cover.url,
          publicId: `tourism/seed/destinations/${destinationSlug}`,
        };
        const doc = await upsert(
          Destination,
          { name: destination.name },
          {
            $set: {
              ...destination,
              cover,
              slug: destinationSlug,
              description: destination.description,
              keywords: destination.keywords,
              ...softDefaults,
              createdBy: owner._id,
            },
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
        const attractionSlug = slug(attraction.attractionName);
        const mainImage = {
          ...(attraction.mainImage || {}),
          publicId: `tourism/seed/attractions/${attractionSlug}`,
        };
        const images = [{ ...mainImage, publicId: `${mainImage.publicId}-1` }];
        const highlightSpots =
          attraction.highlightSpots && attraction.highlightSpots.length
            ? attraction.highlightSpots
            : [
                {
                  name: `${attraction.attractionName} main viewpoint`,
                  type: 'Point',
                  coordinates: attraction.location.coordinates,
                  image: [{ ...mainImage, publicId: `${mainImage.publicId}-view` }],
                  description: 'A photographed viewpoint and orientation stop for visitors.',
                },
                {
                  name: `${attraction.attractionName} cultural stop`,
                  type: 'Point',
                  coordinates: [attraction.location.coordinates[0] + 0.002, attraction.location.coordinates[1] + 0.002],
                  image: [{ ...mainImage, publicId: `${mainImage.publicId}-culture` }],
                  description: 'A short stop covering local history, communities and interpretation.',
                },
              ];
        const { destination: destinationName, ...fields } = attraction;
        const doc = await upsert(
          Attraction,
          { attractionName: attraction.attractionName },
          {
            $set: {
              ...fields,
              altName: attraction.altName || attraction.attractionName,
              destination: destination._id,
              slug: attractionSlug,
              mainImage,
              images,
              highlightSpots,
              location: {
                ...attraction.location,
                name: attraction.location.name || attraction.attractionName,
                address: attraction.location.address || destination.name,
              },
              openingHours: attraction.openingHours || 'Daily 08:00–17:00',
              isAccessibleForFree: Boolean(attraction.isAccessibleForFree),
              publicAccess: attraction.publicAccess !== false,
              slogan: attraction.slogan || `Discover ${attraction.attractionName}`,
              ratingsAverage: attraction.ratingsAverage || 4.5,
              ratingsQuantity: attraction.ratingsQuantity || 0,
              ...softDefaults,
              createdBy: owner._id,
            },
          }
        );
        attractionMap.set(attraction.attractionName, doc);
      }),
    Promise.resolve()
  );
  console.log(`Attractions: ${attractionMap.size}`);

  const tourMap = new Map();
  await tours.reduce(
    (promise, tour, index) =>
      promise.then(async () => {
        const attraction = attractionMap.get(tour.attraction);
        if (!attraction) throw new Error(`Unknown attraction for tour: ${tour.attraction}`);
        const tourSlug = slug(tour.name);
        const mainImage = {
          ...(tour.mainImage || {}),
          publicId: `tourism/seed/tours/${tourSlug}`,
        };
        const location = tour.location || {
          type: 'Point',
          coordinates: attraction.location.coordinates,
          address: attraction.location.address,
          description: `Departure point for ${tour.name}`,
          day: 1,
        };
        const locations = (tour.locations && tour.locations.length ? tour.locations : [location]).map((item) => ({
          ...item,
          type: item.type || 'Point',
        }));
        const startDates = tour.startDates.map((date) => new Date(`${date}T09:00:00.000Z`));
        const { attraction: attractionName, startDates: ignoredStartDates, ...fields } = tour;
        const doc = await upsert(
          Tour,
          { name: tour.name },
          {
            $set: {
              ...fields,
              attraction: attraction._id,
              slug: tourSlug,
              mainImage,
              images: [{ ...mainImage, publicId: `${mainImage.publicId}-1` }],
              guides: guideIds.length ? [guideIds[index % guideIds.length]] : [],
              startDates,
              location,
              locations,
              secretTour: false,
              ratingsAverage: tour.ratingsAverage || 4.5,
              ratingsQuantity: tour.ratingsQuantity || 0,
              ...softDefaults,
              createdBy: owner._id,
            },
          }
        );
        if (tour.price) {
          await Tour.updateOne({ _id: doc._id }, { $set: { priceDiscount: Math.max(0, tour.price - 5) } });
        }
        tourMap.set(tour.name, doc);
      }),
    Promise.resolve()
  );
  console.log(`Tours: ${tourMap.size}`);

  const travelers = seedUsers.filter((user) => user.role === 'user').map((user) => userMap.get(user.email));
  const reviewTexts = [
    'A memorable experience with knowledgeable local guides and beautiful scenery.',
    'Well organised, comfortable and full of useful context about Zimbabwe.',
    'The highlight of our trip. We would happily book this again.',
    'A thoughtful itinerary with plenty of time for photographs and questions.',
    'Friendly guides, strong safety briefing and a genuinely special landscape.',
  ];
  const ratings = [5, 4, 5, 4, 5];
  const reviewDates = [
    new Date('2026-03-12T10:00:00.000Z'),
    new Date('2026-05-18T10:00:00.000Z'),
    new Date('2026-08-09T10:00:00.000Z'),
  ];

  let reviewCount = 0;
  await tours.reduce(
    (promise, tour, index) =>
      promise.then(async () => {
        const doc = tourMap.get(tour.name);
        await [0, 1, 2].reduce(
          (inner, offset) =>
            inner.then(async () => {
              const user = travelers[(index * 3 + offset) % travelers.length];
              await upsert(
                Review,
                { user: user._id, tour: doc._id },
                {
                  $set: {
                    review: reviewTexts[(index + offset) % reviewTexts.length],
                    rating: ratings[(index + offset) % ratings.length],
                    tour: doc._id,
                    user: user._id,
                    authorSnapshot: { username: user.username },
                    createdAt: reviewDates[offset],
                    ...softDefaults,
                    createdBy: owner._id,
                  },
                  $unset: { attraction: 1 },
                }
              );
              reviewCount += 1;
            }),
          Promise.resolve()
        );
      }),
    Promise.resolve()
  );

  await attractions.reduce(
    (promise, attraction, index) =>
      promise.then(async () => {
        const doc = attractionMap.get(attraction.attractionName);
        await [0, 1].reduce(
          (inner, offset) =>
            inner.then(async () => {
              const user = travelers[(index * 2 + offset) % travelers.length];
              await upsert(
                Review,
                { user: user._id, attraction: doc._id },
                {
                  $set: {
                    review: reviewTexts[(index + offset) % reviewTexts.length],
                    rating: ratings[(index + offset) % ratings.length],
                    attraction: doc._id,
                    user: user._id,
                    authorSnapshot: { username: user.username },
                    createdAt: reviewDates[offset],
                    ...softDefaults,
                    createdBy: owner._id,
                  },
                  $unset: { tour: 1 },
                }
              );
              reviewCount += 1;
            }),
          Promise.resolve()
        );
      }),
    Promise.resolve()
  );
  console.log(`Reviews: ${reviewCount}`);

  await Promise.all([
    ...[...tourMap.values()].map((tour) => Review.calcAverageRatings(tour._id, null)),
    ...[...attractionMap.values()].map((attraction) => Review.calcAverageRatings(null, attraction._id)),
  ]);

  const counts = await Promise.all([
    User.countDocuments({ deletedAt: null }),
    Profile.countDocuments({ deletedAt: null }),
    Destination.countDocuments({ deletedAt: null }),
    Attraction.countDocuments({ deletedAt: null }),
    Tour.countDocuments({ deletedAt: null }),
    Review.countDocuments({ deletedAt: null }),
  ]);
  console.log(
    `Seed complete. Active records: users=${counts[0]}, profiles=${counts[1]}, destinations=${counts[2]}, attractions=${counts[3]}, tours=${counts[4]}, reviews=${counts[5]}`
  );
  console.log('Seed complete. The demo accounts use the configured seed password.');
  await assertSeededFields();
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
