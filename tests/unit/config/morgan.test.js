const { redactUrl } = require('../../../src/config/morgan');

describe('morgan redactUrl', () => {
  test('redacts reset and verification tokens from query strings', () => {
    expect(redactUrl('/v1/auth/reset-password?token=secret-token')).toBe('/v1/auth/reset-password?token=[REDACTED]');
    expect(redactUrl('/v1/auth/verify-email?token=secret-token&x=1')).toBe('/v1/auth/verify-email?token=[REDACTED]&x=1');
  });

  test('redacts refresh tokens and preserves unrelated parameters', () => {
    expect(redactUrl('/v1/auth/logout?refreshToken=abc&page=2&sortBy=name:asc')).toBe(
      '/v1/auth/logout?refreshToken=[REDACTED]&page=2&sortBy=name:asc'
    );
  });

  test('leaves URLs without sensitive parameters untouched', () => {
    expect(redactUrl('/v1/attractions?page=2&limit=10')).toBe('/v1/attractions?page=2&limit=10');
    expect(redactUrl('/v1/attractions')).toBe('/v1/attractions');
  });

  test('redacts public invoice capability tokens in path segments', () => {
    expect(redactUrl('/v1/public/invoices/secret-token?x=1')).toBe('/v1/public/invoices/[REDACTED]?x=1');
    expect(redactUrl('/v1/public/invoices/secret-token')).toBe('/v1/public/invoices/[REDACTED]');
  });

  test('redacts API keys, passwords, signatures, and other capability query values', () => {
    expect(redactUrl('/v1/x?apiKey=secret&x=1')).toBe('/v1/x?apiKey=[REDACTED]&x=1');
    expect(redactUrl('/v1/x?api_key=secret&secret=abc&password=pw')).toBe(
      '/v1/x?api_key=[REDACTED]&secret=[REDACTED]&password=[REDACTED]'
    );
    expect(redactUrl('/v1/x?signature=sig&id_token=id')).toBe('/v1/x?signature=[REDACTED]&id_token=[REDACTED]');
  });
});
