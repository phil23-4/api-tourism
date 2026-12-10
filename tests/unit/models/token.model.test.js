const { Token } = require('../../../src/models');

describe('Token model', () => {
  test('has a TTL index on expires so stale tokens are removed', () => {
    const indexes = Token.schema.indexes();
    const ttlIndex = indexes.find(([fields, options]) => fields.expires === 1 && options.expireAfterSeconds === 0);

    expect(ttlIndex).toBeDefined();
  });
});
