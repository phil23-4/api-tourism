const ERROR_CODES = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
  503: 'SERVICE_UNAVAILABLE',
};

const codeForStatus = (statusCode) => ERROR_CODES[statusCode] || (statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');

module.exports = { ERROR_CODES, codeForStatus };
