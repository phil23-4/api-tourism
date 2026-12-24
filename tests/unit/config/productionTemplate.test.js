/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const dotenv = require('dotenv');

const repoRoot = path.resolve(__dirname, '../../..');
const templatePath = path.join(repoRoot, 'deploy/production.env.example');
const template = dotenv.parse(fs.readFileSync(templatePath));

const runConfig = (env) =>
  spawnSync(process.execPath, ['-e', "require('./src/config/config'); console.log('config loaded')"], {
    cwd: repoRoot,
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });

describe('reviewed production environment template', () => {
  test('uses production-safe defaults and requires secrets to be replaced', () => {
    expect(template.NODE_ENV).toBe('production');
    expect(template.PAYMENTS_MOCK).toBe('false');
    expect(template.NOTIFICATIONS_MOCK).toBe('false');
    expect(template.MONGODB_TEST_URL).toBeUndefined();
    expect(template.JWT_SECRET).toBe('CHANGE_ME');
    expect(template.MFA_ENCRYPTION_KEY).toBe('CHANGE_ME');
    expect(template.MFA_ENCRYPTION_KEY_ID).toBe('v1');
    expect(template.BCRYPT_COST).toBe('10');
    expect(template.EXPORT_LEASE_SECONDS).toBe('300');
    expect(template.UNSUBSCRIBE_TOKEN_MINUTES).toBe('60');
    expect(template.METRICS_ENABLED).toBe('true');
    expect(template.OTEL_ENABLED).toBe('true');
    expect(template.METRICS_TOKEN).toBe('CHANGE_ME_METRICS_TOKEN');
    expect(template.SENTRY_DSN).toContain('CHANGE_ME');
    expect(template.RELEASE).toBe('CHANGE_ME_RELEASE');
    expect(template.HTTP_BODY_LIMIT).toBe('1mb');

    const invalid = runConfig({
      ...template,
      DOTENV_CONFIG_PATH: path.join(os.tmpdir(), 'api-tourism-empty.env'),
      MONGODB_URL: 'mongodb://127.0.0.1:27017/zim_tourism?replicaSet=rs0',
      SECRETS_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'api-tourism-template-')),
    });
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toMatch(/JWT_SECRET|MFA_ENCRYPTION_KEY/);
  });

  test('validates after the operator replaces the required secret placeholders', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'api-tourism-template-'));
    const valid = runConfig({
      ...template,
      DOTENV_CONFIG_PATH: path.join(directory, 'empty.env'),
      SECRETS_DIR: directory,
      MONGODB_URL: 'mongodb://127.0.0.1:27017/zim_tourism?replicaSet=rs0',
      JWT_SECRET: 'a'.repeat(64),
      MFA_ENCRYPTION_KEY: 'b'.repeat(64),
      METRICS_TOKEN: 'm'.repeat(32),
      SENTRY_DSN: 'https://public@o0.ingest.sentry.io/0',
      RELEASE: 'zim-tourism-app@2026.12.25',
    });
    expect(valid.status).toBe(0);
    expect(valid.stdout).toContain('config loaded');
  });
});
