const { initSentry, captureException, shutdownSentry } = require('../../../src/observability/sentry');

describe('sentry', () => {
  test('is a no-op without a DSN', async () => {
    expect(initSentry()).toBe(false);
    expect(() => captureException(new Error('test error'), { requestId: 'req-1' })).not.toThrow();
    await expect(shutdownSentry()).resolves.toBeUndefined();
  });
});
