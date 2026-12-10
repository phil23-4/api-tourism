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
