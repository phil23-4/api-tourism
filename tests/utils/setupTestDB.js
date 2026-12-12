const mongoose = require('mongoose');
const os = require('os');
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
    // Driver 7 resolves its OS adapter with a dynamic import, which Jest's
    // CommonJS runtime cannot execute. Supplying the adapter keeps HANDSHAKE
    // client metadata valid in tests without mocking the driver.
    await mongoose.connect(getTestDatabaseUrl(), { runtimeAdapters: { os } });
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
