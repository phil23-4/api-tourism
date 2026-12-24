const Transport = require('winston-transport');
const httpMocks = require('node-mocks-http');
const logger = require('../../../src/config/logger');
const requestId = require('../../../src/middlewares/requestId');
const { runWithRequestContext, currentRequestContext } = require('../../../src/utils/requestContext');

const captureLogs = async (fn) => {
  const records = [];
  const transport = new Transport();
  transport.log = (info, callback) => {
    records.push(info);
    if (callback) callback();
  };
  logger.add(transport);
  try {
    await fn();
  } finally {
    logger.remove(transport);
  }
  return records;
};

describe('request-correlated logging', () => {
  test('adds the active request ID to async application logs and none outside a request', async () => {
    const records = await captureLogs(async () => {
      await runWithRequestContext({ requestId: 'req-ops3-async' }, async () => {
        await new Promise((resolve) => setImmediate(resolve));
        logger.info('correlated message');
      });
      logger.info('background message');
    });

    expect(records.find((record) => record.message === 'correlated message')).toMatchObject({
      requestId: 'req-ops3-async',
    });
    expect(records.find((record) => record.message === 'background message').requestId).toBeUndefined();
  });

  test('the request ID middleware enters the context for downstream handlers', async () => {
    const req = httpMocks.createRequest({ method: 'GET', url: '/health', headers: { 'x-request-id': 'req-ops3-http' } });
    const res = httpMocks.createResponse();
    let seen;
    await new Promise((resolve) => {
      requestId(req, res, () => {
        seen = currentRequestContext();
        resolve();
      });
    });

    expect(seen).toEqual({ requestId: 'req-ops3-http' });
    expect(req.id).toBe('req-ops3-http');
    expect(res.getHeader('X-Request-Id')).toBe('req-ops3-http');
  });
});
