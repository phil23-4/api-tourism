const setupTestDB = require('../../utils/setupTestDB');
const config = require('../../../src/config/config');

describe('setupTestDB database guard', () => {
  const original = {
    env: config.env,
    testUrl: config.mongoose.testUrl,
    url: config.mongoose.url,
  };

  afterEach(() => {
    config.env = original.env;
    config.mongoose.testUrl = original.testUrl;
    config.mongoose.url = original.url;
  });

  test('accepts a database whose name ends with _test', () => {
    config.env = 'test';
    config.mongoose.testUrl = 'mongodb://127.0.0.1:27018/zim_tourism_test';

    expect(setupTestDB.getTestDatabaseUrl()).toBe('mongodb://127.0.0.1:27018/zim_tourism_test');
  });

  test('rejects a production database even when NODE_ENV is test', () => {
    config.env = 'test';
    config.mongoose.testUrl = 'mongodb://127.0.0.1:27018/tourism';

    expect(() => setupTestDB.getTestDatabaseUrl()).toThrow(/non-test database/);
  });

  test('rejects running outside NODE_ENV=test', () => {
    config.env = 'development';
    config.mongoose.testUrl = 'mongodb://127.0.0.1:27018/zim_tourism_test';

    expect(() => setupTestDB.getTestDatabaseUrl()).toThrow(/NODE_ENV=test/);
  });
});
