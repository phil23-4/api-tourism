const httpMocks = require('node-mocks-http');
const requestId = require('../../../src/middlewares/requestId');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('requestId middleware', () => {
  test('preserves a safe incoming request id', () => {
    const req = httpMocks.createRequest({ headers: { 'x-request-id': 'support-ticket-123' } });
    const res = httpMocks.createResponse();
    const next = jest.fn();

    requestId(req, res, next);

    expect(req.id).toBe('support-ticket-123');
    expect(res.locals.requestId).toBe('support-ticket-123');
    expect(res.getHeader('X-Request-Id')).toBe('support-ticket-123');
    expect(next).toHaveBeenCalledWith();
  });

  test('generates a request id when the header is missing', () => {
    const req = httpMocks.createRequest();
    const res = httpMocks.createResponse();
    const next = jest.fn();

    requestId(req, res, next);

    expect(req.id).toMatch(UUID);
    expect(res.getHeader('X-Request-Id')).toBe(req.id);
  });

  test('replaces an unsafe incoming request id', () => {
    const req = httpMocks.createRequest({ headers: { 'x-request-id': 'bad id with spaces!' } });
    const res = httpMocks.createResponse();
    const next = jest.fn();

    requestId(req, res, next);

    expect(req.id).toMatch(UUID);
    expect(req.id).not.toBe('bad id with spaces!');
  });
});
