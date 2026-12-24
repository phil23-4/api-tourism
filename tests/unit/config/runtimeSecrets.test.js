/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadRuntimeSecrets } = require('../../../src/config/runtimeSecrets');

const repoRoot = path.resolve(__dirname, '../../..');

const makeTempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'api-tourism-secrets-'));

describe('runtime secret loading', () => {
  let directory;

  beforeEach(() => {
    directory = makeTempDir();
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('loads credentials from secret-store files and does not overwrite environment values', () => {
    fs.writeFileSync(path.join(directory, 'jwt_secret'), 'file-jwt-secret\n');
    fs.writeFileSync(path.join(directory, 'mfa_encryption_key'), 'file-mfa-encryption-key\n');

    const env = { SECRETS_DIR: directory, JWT_SECRET: 'environment-jwt-secret' };
    const loaded = loadRuntimeSecrets({ env });

    expect(env.JWT_SECRET).toBe('environment-jwt-secret');
    expect(env.MFA_ENCRYPTION_KEY).toBe('file-mfa-encryption-key');
    expect(loaded).toContain('MFA_ENCRYPTION_KEY');
    expect(loaded).not.toContain('JWT_SECRET');
  });

  test('supports explicit NAME_FILE paths and fails loudly when that file is absent', () => {
    const explicit = path.join(directory, 'jwt');
    fs.writeFileSync(explicit, 'explicit-jwt-secret');
    const env = { JWT_SECRET_FILE: explicit };
    loadRuntimeSecrets({ env });
    expect(env.JWT_SECRET).toBe('explicit-jwt-secret');

    expect(() => loadRuntimeSecrets({ env: { JWT_SECRET_FILE: path.join(directory, 'missing') } })).toThrow(/JWT_SECRET/);
  });

  test('production ignores DOTENV_CONFIG_PATH instead of reading a .env credential file', () => {
    const envFile = path.join(directory, 'production.env');
    fs.writeFileSync(
      envFile,
      [
        'NODE_ENV=production',
        'MONGODB_URL=mongodb://127.0.0.1:27017/zim_tourism?replicaSet=rs0',
        `JWT_SECRET=${'a'.repeat(64)}`,
        `MFA_ENCRYPTION_KEY=${'b'.repeat(64)}`,
        'CLIENT_URL=https://app.example.test',
      ].join('\n')
    );
    const result = spawnSync(process.execPath, ['-e', "require('./src/config/config')"], {
      cwd: repoRoot,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        DOTENV_CONFIG_PATH: envFile,
        SECRETS_DIR: directory,
      },
      encoding: 'utf8',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/JWT_SECRET|MFA_ENCRYPTION_KEY|required/);
  });

  test('production config boots from SECRETS_DIR without a repository .env file', () => {
    fs.writeFileSync(path.join(directory, 'jwt_secret'), 'a'.repeat(64));
    fs.writeFileSync(path.join(directory, 'mfa_encryption_key'), 'b'.repeat(64));
    fs.writeFileSync(path.join(directory, 'mongodb_url'), 'mongodb://127.0.0.1:27017/zim_tourism?replicaSet=rs0');
    const result = spawnSync(process.execPath, ['-e', "require('./src/config/config'); console.log('config loaded')"], {
      cwd: repoRoot,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        SECRETS_DIR: directory,
        CLIENT_URL: 'https://app.example.test',
        DOTENV_CONFIG_PATH: path.join(directory, 'does-not-exist.env'),
      },
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('config loaded');
  });
});
