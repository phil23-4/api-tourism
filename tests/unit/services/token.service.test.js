const jwt = require('jsonwebtoken');
const moment = require('moment');
const config = require('../../../src/config/config');
const tokenService = require('../../../src/services/token.service');

describe('tokenService.isTokenPasswordCurrent', () => {
  const userWithChangedPassword = {
    passwordChangedAt: new Date('2026-01-01T00:00:00.000Z'),
  };

  test('rejects a token issued before the password changed', () => {
    const token = tokenService.generateToken(
      '5ebac534954b54139806c112',
      moment().add(1, 'day'),
      'access',
      undefined,
      undefined
    );

    expect(tokenService.isTokenPasswordCurrent(token, userWithChangedPassword)).toBe(false);
  });

  test('accepts a token issued after the password changed', () => {
    const token = tokenService.generateToken(
      '5ebac534954b54139806c112',
      moment().add(1, 'day'),
      'access',
      undefined,
      userWithChangedPassword.passwordChangedAt
    );

    expect(tokenService.isTokenPasswordCurrent(token, userWithChangedPassword)).toBe(true);
  });

  test('accepts legacy tokens without a pwdAt claim', () => {
    const token = jwt.sign({ sub: '5ebac534954b54139806c112', type: 'access', iat: moment().unix() }, config.jwt.secret, {
      algorithm: 'HS256',
    });

    expect(tokenService.isTokenPasswordCurrent(token, userWithChangedPassword)).toBe(true);
  });

  test('accepts a token when the user has never changed their password', () => {
    const token = tokenService.generateToken('5ebac534954b54139806c112', moment().add(1, 'day'), 'access');

    expect(tokenService.isTokenPasswordCurrent(token, {})).toBe(true);
  });
});

describe('tokenService trusted issuer/audience claims', () => {
  const originalIssuer = config.jwt.issuer;
  const originalAudience = config.jwt.audience;

  afterEach(() => {
    config.jwt.issuer = originalIssuer;
    config.jwt.audience = originalAudience;
  });

  test('signs tokens with the configured issuer and audience', () => {
    config.jwt.issuer = 'zim-tourism-api';
    config.jwt.audience = 'zim-tourism-client';
    const token = tokenService.generateToken('5ebac534954b54139806c112', moment().add(1, 'day'), 'access');
    const decoded = jwt.decode(token);

    expect(decoded.iss).toBe('zim-tourism-api');
    expect(decoded.aud).toBe('zim-tourism-client');
    expect(() =>
      jwt.verify(token, config.jwt.secret, { issuer: 'another-issuer', audience: 'zim-tourism-client' })
    ).toThrow();
    expect(() =>
      jwt.verify(token, config.jwt.secret, { issuer: 'zim-tourism-api', audience: 'another-audience' })
    ).toThrow();
  });

  test('rejects tokens whose issuer or audience no longer matches configuration', async () => {
    config.jwt.issuer = 'zim-tourism-api';
    config.jwt.audience = 'zim-tourism-client';
    const token = tokenService.generateToken('5ebac534954b54139806c112', moment().add(1, 'day'), 'access');

    config.jwt.issuer = 'different-issuer';
    await expect(tokenService.verifyToken(token, 'access')).rejects.toThrow();

    config.jwt.issuer = 'zim-tourism-api';
    config.jwt.audience = 'different-audience';
    await expect(tokenService.verifyToken(token, 'access')).rejects.toThrow();
  });
});
