const path = require('path');
const config = require('../../../src/config/config');

describe('isolated Jest environment', () => {
  test('uses an empty dotenv fixture instead of the repository .env', () => {
    expect(config.env).toBe('test');
    expect(process.env.DOTENV_CONFIG_PATH).toBe(path.resolve(__dirname, '../../fixtures/empty.env'));
  });
});
