const config = require('../../../src/config/config');
const { createHttpServer } = require('../../../src/utils/httpServer');

describe('HTTP server timeout configuration', () => {
  test('applies explicit request, header, keep-alive, and header-count limits', () => {
    const server = createHttpServer((req, res) => res.end('ok'));
    expect(server.requestTimeout).toBe(config.http.requestTimeoutMs);
    expect(server.headersTimeout).toBe(config.http.headersTimeoutMs);
    expect(server.keepAliveTimeout).toBe(config.http.keepAliveTimeoutMs);
    expect(server.maxHeadersCount).toBe(config.http.maxHeadersCount);
    server.close();
  });

  test('ships conservative defaults with headers timeout below request timeout', () => {
    expect(config.http).toMatchObject({
      requestTimeoutMs: 30000,
      headersTimeoutMs: 15000,
      keepAliveTimeoutMs: 5000,
      maxHeadersCount: 200,
      bodyLimit: '1mb',
      parameterLimit: 1000,
    });
    expect(config.http.headersTimeoutMs).toBeLessThanOrEqual(config.http.requestTimeoutMs);
  });
});
