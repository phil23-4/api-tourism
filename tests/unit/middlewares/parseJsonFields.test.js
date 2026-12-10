const httpMocks = require('node-mocks-http');
const parseJsonFields = require('../../../src/middlewares/parseJsonFields');

describe('parseJsonFields middleware', () => {
  test('parses selected JSON string fields', () => {
    const req = httpMocks.createRequest({
      body: {
        location: '{"type":"Point","coordinates":[31,-17]}',
        highlights: '[{"name":"View"}]',
      },
    });
    const next = jest.fn();

    parseJsonFields(['location', 'highlights'])(req, httpMocks.createResponse(), next);

    expect(req.body.location).toEqual({ type: 'Point', coordinates: [31, -17] });
    expect(req.body.highlights).toEqual([{ name: 'View' }]);
    expect(next).toHaveBeenCalledWith();
  });

  test('leaves invalid JSON and unlisted fields untouched', () => {
    const req = httpMocks.createRequest({
      body: {
        location: '{not-json',
        description: '[still a string]',
      },
    });
    const next = jest.fn();

    parseJsonFields(['location'])(req, httpMocks.createResponse(), next);

    expect(req.body.location).toBe('{not-json');
    expect(req.body.description).toBe('[still a string]');
    expect(next).toHaveBeenCalledWith();
  });

  test('ignores non-string values', () => {
    const req = httpMocks.createRequest({ body: { location: { type: 'Point' } } });
    const next = jest.fn();

    parseJsonFields(['location'])(req, httpMocks.createResponse(), next);

    expect(req.body.location).toEqual({ type: 'Point' });
    expect(next).toHaveBeenCalledWith();
  });
});
