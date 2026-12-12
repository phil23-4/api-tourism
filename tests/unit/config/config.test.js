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
    CORS_ORIGINS: '',
    TRUST_PROXY: '0',
    ...overrides,
  };

  const script = `
    try {
      const config = require('./src/config/config');
      console.log(JSON.stringify({ cors: config.cors, clientUrl: config.clientUrl, trustProxy: config.trustProxy, env: config.env, metrics: config.metrics, otel: config.otel, sentry: config.sentry }));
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

  test('rejects a malformed CORS origin', () => {
    const result = runConfig({ CORS_ORIGINS: 'not-a-url' });

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('CORS_ORIGINS');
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

  test('allows a short JWT secret outside production', () => {
    const result = runConfig({ NODE_ENV: 'development', JWT_SECRET: 'development-only' });

    expect(result.status).toBe(0);
    expect(readConfig(result).env).toBe('development');
  });
});
