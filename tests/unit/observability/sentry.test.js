const Sentry = require('@sentry/node');
const config = require('../../../src/config/config');
const logger = require('../../../src/config/logger');
const { initSentry, captureException, shutdownSentry } = require('../../../src/observability/sentry');

describe('sentry', () => {
  test('is a no-op without a DSN', async () => {
    expect(initSentry()).toBe(false);
    expect(() => captureException(new Error('test error'), { requestId: 'req-1' })).not.toThrow();
    await expect(shutdownSentry()).resolves.toBeUndefined();
  });

  test('initializes OpenTelemetry integration and the Winston log transport with a DSN', () => {
    const originalDsn = config.sentry.dsn;
    config.sentry.dsn = 'https://example@o0.ingest.sentry.io/0';
    const init = jest.spyOn(Sentry, 'init').mockImplementation(() => {});
    const expressIntegration = jest.spyOn(Sentry, 'expressIntegration');
    const transportCount = logger.transports.length;

    try {
      expect(initSentry()).toBe(true);
      expect(init).toHaveBeenCalledWith(
        expect.objectContaining({
          dsn: config.sentry.dsn,
          environment: config.sentry.environment,
          release: config.sentry.release,
          enableOpenTelemetrySetup: false,
          sendDefaultPii: false,
        })
      );
      expect(init.mock.calls[0][0].integrations.map((integration) => integration.name)).toEqual(
        expect.arrayContaining(['OpenTelemetry', 'Express'])
      );
      expect(expressIntegration).toHaveBeenCalledWith({ shouldHandleError: false });
      expect(init.mock.calls[0][0]).not.toHaveProperty('tracesSampleRate');
      expect(logger.transports).toHaveLength(transportCount + 1);
    } finally {
      config.sentry.dsn = originalDsn;
    }
  });
});
