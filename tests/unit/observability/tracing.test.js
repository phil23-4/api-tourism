const { ignoredIncomingPath, startTracing, shutdownTracing } = require('../../../src/observability/tracing');

describe('tracing', () => {
  test('ignores health, readiness, and metrics paths', () => {
    expect(ignoredIncomingPath({ url: '/health' })).toBe(true);
    expect(ignoredIncomingPath({ url: '/ready?full=1' })).toBe(true);
    expect(ignoredIncomingPath({ url: '/metrics' })).toBe(true);
    expect(ignoredIncomingPath({ url: '/v1/tours' })).toBe(false);
  });

  test('does not start when tracing is disabled', async () => {
    expect(startTracing()).toBe(false);
    await expect(shutdownTracing()).resolves.toBeUndefined();
  });
});
