const httpMocks = require('node-mocks-http');
const config = require('../../../src/config/config');
const {
  metricsEndpoint,
  routeLabel,
  isMetricsAuthorized,
  setDatabaseReady,
  register,
} = require('../../../src/observability/metrics');

const originalMetrics = { ...config.metrics };

describe('metrics', () => {
  afterEach(() => {
    config.metrics.enabled = originalMetrics.enabled;
    config.metrics.token = originalMetrics.token;
  });

  test('labels routes by Express path rather than raw ids', () => {
    expect(routeLabel({ baseUrl: '/v1/tours', route: { path: '/:tourId' } })).toBe('/v1/tours/:tourId');
    expect(routeLabel({ baseUrl: '/v1/tours', route: { path: '/' } })).toBe('/v1/tours');
    expect(routeLabel({ route: undefined })).toBe('unmatched');
  });

  test('compares metric tokens with a length check and timing-safe compare', () => {
    expect(isMetricsAuthorized('metrics-token', 'metrics-token')).toBe(true);
    expect(isMetricsAuthorized('short', 'metrics-token')).toBe(false);
    expect(isMetricsAuthorized(undefined, 'metrics-token')).toBe(false);
  });

  test('is a no-op passthrough when metrics are disabled', async () => {
    config.metrics.enabled = false;
    const next = jest.fn();
    const req = httpMocks.createRequest({ method: 'GET', url: '/metrics' });
    const res = httpMocks.createResponse();

    await metricsEndpoint(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  test('rejects a scrape with the wrong token', async () => {
    config.metrics.enabled = true;
    config.metrics.token = 'metrics-token-32-characters-long';
    const req = httpMocks.createRequest({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer wrong-token' },
    });
    const res = httpMocks.createResponse();

    await metricsEndpoint(req, res, () => {});

    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res._getData())).toEqual({ code: 401, errorCode: 'UNAUTHORIZED', message: 'Unauthorized' });
  });

  test('serves the Prometheus registry with a valid token', async () => {
    config.metrics.enabled = true;
    config.metrics.token = 'metrics-token-32-characters-long';
    const req = httpMocks.createRequest({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: 'Bearer metrics-token-32-characters-long' },
    });
    const res = httpMocks.createResponse();

    await metricsEndpoint(req, res, () => {});

    expect(res.statusCode).toBe(200);
    expect(res.getHeader('content-type')).toBe(register.contentType);
    expect(res._getData()).toContain('zim_tourism_http_requests_total');
  });

  test('tracks database readiness', async () => {
    setDatabaseReady(true);
    expect(await register.metrics()).toMatch(/zim_tourism_database_ready 1/);
    setDatabaseReady(false);
    expect(await register.metrics()).toMatch(/zim_tourism_database_ready 0/);
  });
});
