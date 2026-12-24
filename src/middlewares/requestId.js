const crypto = require('crypto');
const { runWithRequestContext } = require('../utils/requestContext');

const HEADER = 'x-request-id';
const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Trust an incoming request id only when it is safe to log, otherwise create one.
 * The id is exposed on the response so clients can correlate support tickets.
 */
const requestId = (req, res, next) => {
  const incoming = req.headers ? req.headers[HEADER] : undefined;
  const id = typeof incoming === 'string' && VALID_REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();

  req.id = id;
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  return runWithRequestContext({ requestId: id }, next);
};

module.exports = requestId;
