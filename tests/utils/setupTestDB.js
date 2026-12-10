const mongoose = require('mongoose');
const config = require('../../src/config/config');
const models = require('../../src/models');

const getDatabaseName = (uri) => {
  const withoutQuery = uri.split('?')[0].replace(/\/$/, '');
  return withoutQuery.split('/').pop();
};

const getTestDatabaseUrl = () => {
  const url = config.mongoose.testUrl || config.mongoose.url;

  if (config.env !== 'test') {
    throw new Error('Refusing to run tests outside NODE_ENV=test');
  }

  if (!getDatabaseName(url).endsWith('_test')) {
    throw new Error(
      'Refusing to run tests against a non-test database. Set MONGODB_TEST_URL to a database whose name ends with _test.'
    );
  }

  return url;
};

const setupTestDB = () => {
  beforeAll(async () => {
    await mongoose.connect(getTestDatabaseUrl());
    // Wait for unique/geospatial/TTL indexes before tests query them.
    await Promise.all(Object.values(models).map((model) => model.init()));
  });

  beforeEach(async () => {
    await Promise.all(Object.values(mongoose.connection.collections).map(async (collection) => collection.deleteMany()));
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });
};

module.exports = setupTestDB;
module.exports.getTestDatabaseUrl = getTestDatabaseUrl;
