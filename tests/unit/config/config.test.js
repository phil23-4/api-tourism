const path = require('path');
// eslint-disable-next-line security/detect-child-process
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '../../..');

const runConfig = (overrides = {}) => {
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    MONGODB_URL: 'mongodb://127.0.0.1:27017/zim_tourism',
    MONGODB_TEST_URL: 'mongodb://127.0.0.1:27017/zim_tourism_test',
    JWT_SECRET: 'a'.repeat(64),
    MFA_ENCRYPTION_KEY: 'b'.repeat(64),
    CORS_ORIGINS: '',
    TRUST_PROXY: '0',
    ...overrides,
  };

  const script = `
    try {
      const config = require('./src/config/config');
      console.log(JSON.stringify({ cors: config.cors, clientUrl: config.clientUrl, publicApiUrl: config.publicApiUrl, trustProxy: config.trustProxy, env: config.env, http: config.http, metrics: config.metrics, otel: config.otel, sentry: config.sentry, payments: config.payments, mfa: config.mfa, auth: config.auth, verifyEmailExpirationMinutes: config.jwt.verifyEmailExpirationMinutes, smtp: { connectionTimeout: config.email.smtp.connectionTimeout, greetingTimeout: config.email.smtp.greetingTimeout, socketTimeout: config.email.smtp.socketTimeout } }));
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  `;

  return spawnSync(process.execPath, ['-e', script], { cwd: repoRoot, env, encoding: 'utf8' });
};

const readConfig = (result) => {
  const lines = result.stdout.trim().split('\n');
  return JSON.parse(lines[lines.length - 1]);
};

describe('production config validation', () => {
  test('keeps verification links usable for 60 minutes and bounds SMTP timeouts', () => {
    const result = runConfig({});

    expect(result.status).toBe(0);
    const config = readConfig(result);
    expect(config.verifyEmailExpirationMinutes).toBe(60);
    expect(config.smtp).toEqual({ connectionTimeout: 30000, greetingTimeout: 30000, socketTimeout: 60000 });
  });

  test('rejects a short JWT secret', () => {
    const result = runConfig({ JWT_SECRET: 'too-short' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('JWT_SECRET');
    expect(result.stderr).toContain('at least 32 characters');
  });

  test('rejects a documented sample JWT secret', () => {
    const result = runConfig({ JWT_SECRET: 'change-me-to-a-long-random-string' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('JWT_SECRET');
    expect(result.stderr).toContain('sample or placeholder');
  });

  test('requires an independent MFA encryption key in production', () => {
    const missing = runConfig({ MFA_ENCRYPTION_KEY: '' });
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('MFA_ENCRYPTION_KEY');

    const sameAsJwt = runConfig({ MFA_ENCRYPTION_KEY: 'a'.repeat(64) });
    expect(sameAsJwt.status).not.toBe(0);
    expect(sameAsJwt.stderr).toContain('independent from JWT_SECRET');
  });

  test('accepts versioned MFA key rotation settings and supports previous keys', () => {
    const result = runConfig({
      MFA_ENCRYPTION_KEY: 'new-key-'.padEnd(64, 'x'),
      MFA_ENCRYPTION_KEY_ID: 'v2',
      MFA_ENCRYPTION_PREVIOUS_KEYS: JSON.stringify({ v1: 'b'.repeat(64) }),
    });
    expect(result.status).toBe(0);
    const config = readConfig(result);
    expect(config.mfa).toMatchObject({ encryptionKeyId: 'v2', previousEncryptionKeys: { v1: 'b'.repeat(64) } });
    expect(config.auth.passwordHashCost).toBe(10);
  });

  test('rejects malformed previous MFA key rotation settings', () => {
    const result = runConfig({ MFA_ENCRYPTION_PREVIOUS_KEYS: 'not-json' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('MFA_ENCRYPTION_PREVIOUS_KEYS');
  });

  test('rejects a malformed CORS origin', () => {
    const result = runConfig({ CORS_ORIGINS: 'not-a-url' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('CORS_ORIGINS');
  });

  test('rejects a wildcard CORS origin in production', () => {
    const result = runConfig({ CORS_ORIGINS: '*' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('CORS_ORIGINS');
    expect(result.stderr).toContain('cannot include "*" in production');
  });

  test('allows a wildcard CORS origin outside production', () => {
    const result = runConfig({ NODE_ENV: 'development', CORS_ORIGINS: '*' });

    expect(result.status).toBe(0);
    expect(readConfig(result).cors.origins).toEqual(['*']);
  });

  test('rejects a negative trust proxy', () => {
    const result = runConfig({ TRUST_PROXY: '-1' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('TRUST_PROXY');
  });

  test('defaults the CORS allowlist to CLIENT_URL in production', () => {
    const result = runConfig({ CLIENT_URL: 'https://app.example.com/' });

    expect(result.status).toBe(0);
    const config = readConfig(result);
    expect(config.clientUrl).toBe('https://app.example.com');
    expect(config.cors.origins).toEqual(['https://app.example.com']);
  });

  test('parses CORS origins and trust proxy', () => {
    const result = runConfig({
      CORS_ORIGINS: 'https://app.example.com, https://admin.example.com',
      TRUST_PROXY: '2',
    });

    expect(result.status).toBe(0);
    const config = readConfig(result);
    expect(config.cors.origins).toEqual(['https://app.example.com', 'https://admin.example.com']);
    expect(config.trustProxy).toBe(2);
  });

  test('requires METRICS_TOKEN when metrics are enabled in production', () => {
    const result = runConfig({ METRICS_ENABLED: 'true', METRICS_TOKEN: '' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('METRICS_TOKEN');
  });

  test('accepts a token when metrics are enabled in production', () => {
    const result = runConfig({ METRICS_ENABLED: 'true', METRICS_TOKEN: 'metrics-token-32-characters-long' });

    expect(result.status).toBe(0);
    const config = readConfig(result);
    expect(config.metrics).toEqual({ enabled: true, token: 'metrics-token-32-characters-long' });
  });

  test('observability is disabled by default', () => {
    const result = runConfig({ METRICS_ENABLED: 'false', OTEL_ENABLED: 'false' });

    expect(result.status).toBe(0);
    const config = readConfig(result);
    expect(config.metrics.enabled).toBe(false);
    expect(config.otel).toMatchObject({ enabled: false, sampleRate: 0.1, serviceName: 'zim-tourism-api' });
    expect(config.sentry.environment).toBe('production');
  });

  test('rejects the mock payment provider in production', () => {
    const result = runConfig({ PAYMENTS_MOCK: 'true' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('PAYMENTS_MOCK');
  });

  test('rejects mock notification channels in production', () => {
    const result = runConfig({ NOTIFICATIONS_MOCK: 'true' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('NOTIFICATIONS_MOCK');
  });

  test('provides safe payment defaults in production', () => {
    const result = runConfig({});

    expect(result.status).toBe(0);
    const config = readConfig(result);
    expect(config.payments).toMatchObject({
      mock: false,
      holdMinutes: 30,
      reconcileStaleMinutes: 15,
      reconcileBatchSize: 100,
      webhookRetentionDays: 90,
      allowManualRefunds: true,
    });
    expect(config.payments.stripe.captureMethod).toBe('automatic');
    expect(config.payments.stripe.supportedCurrencies).toEqual(['USD']);
    expect(config.payments.paynow.supportedCurrencies).toEqual(['USD', 'ZiG']);
    expect(config.payments.paynow.resultUrl).toBe('http://localhost:3000/v1/webhooks/paynow');
  });

  test('allows a short JWT secret outside production', () => {
    const result = runConfig({ NODE_ENV: 'development', JWT_SECRET: 'development-only' });

    expect(result.status).toBe(0);
    expect(readConfig(result).env).toBe('development');
  });

  test('sets explicit HTTP request/header/body limits', () => {
    const result = runConfig({
      HTTP_REQUEST_TIMEOUT_MS: '25000',
      HTTP_HEADERS_TIMEOUT_MS: '12000',
      HTTP_KEEP_ALIVE_TIMEOUT_MS: '4000',
      HTTP_MAX_HEADERS_COUNT: '150',
      HTTP_BODY_LIMIT: '2mb',
      HTTP_PARAMETER_LIMIT: '500',
    });

    expect(result.status).toBe(0);
    expect(readConfig(result).http).toEqual({
      requestTimeoutMs: 25000,
      headersTimeoutMs: 12000,
      keepAliveTimeoutMs: 4000,
      maxHeadersCount: 150,
      bodyLimit: '2mb',
      parameterLimit: 500,
    });
  });

  test('rejects a header timeout longer than the request timeout', () => {
    const result = runConfig({ HTTP_REQUEST_TIMEOUT_MS: '5000', HTTP_HEADERS_TIMEOUT_MS: '6000' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('HTTP_HEADERS_TIMEOUT_MS');
  });

  test('rejects placeholder metrics tokens in production', () => {
    const result = runConfig({ METRICS_ENABLED: 'true', METRICS_TOKEN: 'CHANGE_ME_METRICS_TOKEN' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('METRICS_TOKEN');
    expect(result.stderr).toContain('placeholder');
  });

  test('requires an OTLP endpoint when tracing is enabled in production', () => {
    const missing = runConfig({ OTEL_ENABLED: 'true', OTEL_EXPORTER_OTLP_ENDPOINT: '' });
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('OTEL_EXPORTER_OTLP_ENDPOINT');

    const valid = runConfig({ OTEL_ENABLED: 'true', OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.example.test/v1/traces' });
    expect(valid.status).toBe(0);
    expect(readConfig(valid).otel.endpoint).toBe('https://otel.example.test/v1/traces');
  });

  test('rejects placeholder Sentry DSN and release identifiers in production', () => {
    const dsn = runConfig({ SENTRY_DSN: 'https://CHANGE_ME@o0.ingest.sentry.io/0' });
    expect(dsn.status).not.toBe(0);
    expect(dsn.stderr).toContain('SENTRY_DSN');

    const release = runConfig({ RELEASE: 'CHANGE_ME_RELEASE' });
    expect(release.status).not.toBe(0);
    expect(release.stderr).toContain('RELEASE');

    const valid = runConfig({
      SENTRY_DSN: 'https://public@o0.ingest.sentry.io/0',
      RELEASE: 'zim-tourism-app@2026.12.25',
    });
    expect(valid.status).toBe(0);
    expect(readConfig(valid).sentry.release).toBe('zim-tourism-app@2026.12.25');
  });
});
