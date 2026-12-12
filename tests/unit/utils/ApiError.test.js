const ApiError = require('../../../src/utils/ApiError');

describe('ApiError', () => {
  test('derives a stable error code from the HTTP status', () => {
    expect(new ApiError(404, 'missing').errorCode).toBe('NOT_FOUND');
    expect(new ApiError(401, 'missing').errorCode).toBe('UNAUTHORIZED');
    expect(new ApiError(500, 'boom').errorCode).toBe('INTERNAL_ERROR');
  });

  test('accepts a specific error code', () => {
    expect(new ApiError(409, 'reused', true, '', 'IDEMPOTENCY_KEY_REUSED').errorCode).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});
