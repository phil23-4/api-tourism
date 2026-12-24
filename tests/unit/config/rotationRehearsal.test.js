/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '../../..');

const readConfig = (directory, { mfaKeyId = 'v1' } = {}) => {
  const script = `
    const config = require('./src/config/config');
    console.log(JSON.stringify({
      jwtSecret: config.jwt.secret,
      mfaKey: config.mfa.encryptionKey,
      mfaKeyId: config.mfa.encryptionKeyId,
      mfaPreviousKeys: config.mfa.previousEncryptionKeys,
      stripeSecret: config.payments.stripe.secretKey,
      stripeWebhookSecret: config.payments.stripe.webhookSecret,
      paynowKey: config.payments.paynow.integrationKey,
      smtpPassword: config.email.smtp.auth.pass,
      cloudinarySecret: config.cloud.api_secret,
      databaseUrl: config.mongoose.url,
    }));
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: repoRoot,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      SECRETS_DIR: directory,
      CLIENT_URL: 'https://app.example.test',
      CORS_ORIGINS: 'https://app.example.test',
      TRUST_PROXY: '1',
      MFA_ENCRYPTION_KEY_ID: mfaKeyId,
    },
    encoding: 'utf8',
  });
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout.trim().split('\n').pop());
};

const writeSecrets = (directory, values) => {
  Object.entries(values).forEach(([name, value]) => {
    fs.writeFileSync(path.join(directory, name), value);
  });
};

describe('credential-store rotation rehearsal', () => {
  let directory;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'api-tourism-rotation-'));
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('a new secret-store revision replaces all production credentials on restart', () => {
    const initial = {
      jwt_secret: 'a'.repeat(64),
      mfa_encryption_key: 'b'.repeat(64),
      mongodb_url: 'mongodb://user-a:pass-a@db-a.example.test:27017/zim_tourism?tls=true&replicaSet=rs0',
      stripe_secret_key: 'sk_test_initial',
      stripe_webhook_secret: 'whsec_initial',
      paynow_integration_key: 'paynow-initial',
      smtp_password: 'smtp-initial',
      cloud_api_secret: 'cloudinary-initial',
    };
    writeSecrets(directory, initial);
    const before = readConfig(directory);
    expect(before).toMatchObject({
      jwtSecret: initial.jwt_secret,
      mfaKey: initial.mfa_encryption_key,
      stripeSecret: initial.stripe_secret_key,
      stripeWebhookSecret: initial.stripe_webhook_secret,
      paynowKey: initial.paynow_integration_key,
      smtpPassword: initial.smtp_password,
      cloudinarySecret: initial.cloud_api_secret,
      databaseUrl: initial.mongodb_url,
    });

    const rotated = {
      jwt_secret: 'c'.repeat(64),
      mfa_encryption_key: 'd'.repeat(64),
      mfa_encryption_previous_keys: JSON.stringify({ v1: initial.mfa_encryption_key }),
      mongodb_url: 'mongodb://user-b:pass-b@db-b.example.test:27017/zim_tourism?tls=true&replicaSet=rs0',
      stripe_secret_key: 'sk_test_rotated',
      stripe_webhook_secret: 'whsec_rotated',
      paynow_integration_key: 'paynow-rotated',
      smtp_password: 'smtp-rotated',
      cloud_api_secret: 'cloudinary-rotated',
    };
    writeSecrets(directory, rotated);
    const after = readConfig(directory, { mfaKeyId: 'v2' });

    expect(after.jwtSecret).toBe(rotated.jwt_secret);
    expect(after.mfaKey).toBe(rotated.mfa_encryption_key);
    expect(after.mfaKeyId).toBe('v2');
    expect(after.mfaPreviousKeys).toEqual({ v1: initial.mfa_encryption_key });
    expect(after.stripeSecret).toBe(rotated.stripe_secret_key);
    expect(after.stripeWebhookSecret).toBe(rotated.stripe_webhook_secret);
    expect(after.paynowKey).toBe(rotated.paynow_integration_key);
    expect(after.smtpPassword).toBe(rotated.smtp_password);
    expect(after.cloudinarySecret).toBe(rotated.cloud_api_secret);
    expect(after.databaseUrl).toBe(rotated.mongodb_url);
  });
});
