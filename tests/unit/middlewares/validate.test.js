const Joi = require('joi');
const httpMocks = require('node-mocks-http');
const httpStatus = require('http-status');
const validate = require('../../../src/middlewares/validate');

describe('validate middleware', () => {
  test('strips unknown body fields before the controller sees them', async () => {
    const req = httpMocks.createRequest({
      body: { name: 'Valid', role: 'admin' },
      query: { unknown: 'value' },
      params: {},
    });
    const next = jest.fn();

    validate({ body: Joi.object().keys({ name: Joi.string().required() }) })(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith();
    expect(req.body).toEqual({ name: 'Valid' });
    expect(req.body).not.toHaveProperty('role');
  });

  test('converts multipart-style strings into numbers', () => {
    const req = httpMocks.createRequest({ body: { price: '100' }, query: {}, params: {} });
    const next = jest.fn();

    validate({ body: Joi.object().keys({ price: Joi.number().required() }) })(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith();
    expect(req.body.price).toBe(100);
  });

  test('passes a 400 ApiError for invalid input', () => {
    const req = httpMocks.createRequest({ body: {}, query: {}, params: {} });
    const next = jest.fn();

    validate({ body: Joi.object().keys({ name: Joi.string().required() }) })(req, httpMocks.createResponse(), next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: httpStatus.BAD_REQUEST, message: expect.stringContaining('name') })
    );
  });
});
