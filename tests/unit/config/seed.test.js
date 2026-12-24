const path = require('path');
// eslint-disable-next-line security/detect-child-process
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '../../..');

const runSeed = (overrides = {}) =>
  spawnSync(process.execPath, ['scripts/seed-zimbabwe.js', '--allow-production'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      MONGODB_URL: 'mongodb://127.0.0.1:27017/zim_tourism',
      JWT_SECRET: 'a'.repeat(64),
      MFA_ENCRYPTION_KEY: 'b'.repeat(64),
      CLIENT_URL: 'https://app.example.com',
      CORS_ORIGINS: 'https://app.example.com',
      SEED_USER_PASSWORD: '',
      ...overrides,
    },
    encoding: 'utf8',
  });

describe('production seed password safety', () => {
  test('refuses production seeding without a password', () => {
    const result = runSeed();

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SEED_USER_PASSWORD');
  });

  test('refuses the documented demo password in production', () => {
    const result = runSeed({ SEED_USER_PASSWORD: 'ExploreZim2027!' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SEED_USER_PASSWORD');
  });

  test('refuses a short production seed password', () => {
    const result = runSeed({ SEED_USER_PASSWORD: 'short-pass' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('SEED_USER_PASSWORD');
  });
});
