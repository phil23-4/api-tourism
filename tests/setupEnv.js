const path = require('path');

// Tests must not read the repository-root .env: it can contain production
// credentials and would make results depend on the developer's local setup.
// Configure tests only through explicit environment variables or CI secrets.
process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = path.join(__dirname, 'fixtures', 'empty.env');
