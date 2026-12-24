const setupTestDB = require('../utils/setupTestDB');
const { Review, Tour } = require('../../src/models');
const { userOne, insertUsers } = require('../fixtures/user.fixture');
const {
  migrateReviewUniqueness,
  LEGACY_REVIEW_UNIQUE_INDEXES,
  REVIEW_ACTIVE_UNIQUE_INDEXES,
} = require('../../scripts/migrate-indexes');

setupTestDB();

const indexNames = async () => (await Review.collection.indexes()).map((index) => index.name);

const dropIfExists = async (name) => {
  if ((await indexNames()).includes(name)) await Review.collection.dropIndex(name);
};

const createLegacyReviewIndexes = async () => {
  await Review.collection.createIndex(
    { user: 1, tour: 1 },
    { name: 'user_1_tour_1', unique: true, partialFilterExpression: { tour: { $exists: true } } }
  );
  await Review.collection.createIndex(
    { user: 1, attraction: 1 },
    { name: 'user_1_attraction_1', unique: true, partialFilterExpression: { attraction: { $exists: true } } }
  );
};

describe('DATA-1 review uniqueness index migration', () => {
  test('replaces legacy all-document uniqueness with active-only indexes and preserves dry-run', async () => {
    await insertUsers([userOne]);
    const tour = await Tour.create({
      name: 'DATA-1 index migration tour',
      duration: 2,
      maxGroupSize: 4,
      difficulty: 'easy',
      price: 100,
      description: 'A tour used to test review index migration.',
      startDates: [new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)],
      currency: 'USD',
    });
    await Promise.all([...LEGACY_REVIEW_UNIQUE_INDEXES, ...REVIEW_ACTIVE_UNIQUE_INDEXES].map((name) => dropIfExists(name)));
    await createLegacyReviewIndexes();

    const deleted = await Review.create({
      review: 'A review deleted before migration',
      rating: 5,
      tour: tour._id,
      user: userOne._id,
      deletedAt: new Date(),
    });

    const dryRun = await migrateReviewUniqueness({ dryRun: true });
    expect(dryRun.legacyReviewIndexesToDrop).toEqual(expect.arrayContaining(LEGACY_REVIEW_UNIQUE_INDEXES));
    expect(dryRun.newReviewIndexesToCreate).toEqual(expect.arrayContaining(REVIEW_ACTIVE_UNIQUE_INDEXES));
    const namesBefore = await indexNames();
    expect(namesBefore).toEqual(expect.arrayContaining(LEGACY_REVIEW_UNIQUE_INDEXES));
    expect(namesBefore).not.toEqual(expect.arrayContaining(REVIEW_ACTIVE_UNIQUE_INDEXES));

    const applied = await migrateReviewUniqueness();
    expect(applied.legacyReviewIndexesDropped).toEqual(expect.arrayContaining(LEGACY_REVIEW_UNIQUE_INDEXES));
    const indexes = await Review.collection.indexes();
    const migrationIndexNames = indexes.map((index) => index.name);
    LEGACY_REVIEW_UNIQUE_INDEXES.forEach((name) => expect(migrationIndexNames).not.toContain(name));
    REVIEW_ACTIVE_UNIQUE_INDEXES.forEach((name) => {
      const index = indexes.find((candidate) => candidate.name === name);
      expect(index).toMatchObject({ unique: true });
      expect(index.partialFilterExpression).toMatchObject({ deletedAt: null });
    });

    const replacement = await Review.create({
      review: 'An active replacement review',
      rating: 4,
      tour: tour._id,
      user: userOne._id,
    });
    expect(replacement).toBeDefined();
    await expect(
      Review.create({
        review: 'A duplicate active review',
        rating: 4,
        tour: tour._id,
        user: userOne._id,
      })
    ).rejects.toThrow(/duplicate key|E11000/);

    const stillDeleted = await Review.findById(deleted._id).setOptions({ includeDeleted: true });
    expect(stillDeleted.deletedAt).toBeInstanceOf(Date);
  });
});
