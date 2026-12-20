const {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  verifyTotp,
  totpUri,
  generateRecoveryCodes,
  hashRecoveryCode,
} = require('../../../src/utils/mfa');

const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('MFA utilities', () => {
  test('matches RFC 6238 SHA-1 vectors', () => {
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
    expect(hotp(RFC_SECRET, 1, 8)).toBe('94287082');
    expect(hotp(RFC_SECRET, 37037036, 8)).toBe('07081804');
  });

  test('round-trips base32 secrets and rejects malformed values', () => {
    const buffer = Buffer.from('totp-secret-bytes');
    expect(base32Decode(base32Encode(buffer)).equals(buffer)).toBe(true);
    expect(() => base32Decode('not-base32!')).toThrow(/base32/);
  });

  test('verifies a code in the time window and returns the matched step', () => {
    const secret = generateTotpSecret();
    const now = 1700000000000;
    const step = Math.floor(now / 1000 / 30);
    const code = hotp(secret, step);

    expect(verifyTotp(secret, code, { time: now })).toBe(step);
    expect(verifyTotp(secret, '000000', { time: now })).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step - 1), { time: now, window: 1 })).toBe(step - 1);
    expect(verifyTotp(secret, hotp(secret, step - 2), { time: now, window: 1 })).toBeNull();
  });

  test('builds an otpauth URI and hashes normalized recovery codes', () => {
    const uri = totpUri({ secret: RFC_SECRET, accountName: 'admin@example.com', issuer: 'Zim Tourism' });
    expect(uri).toContain('otpauth://totp/Zim%20Tourism:admin%40example.com');
    expect(uri).toContain(`secret=${RFC_SECRET}`);

    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(hashRecoveryCode(codes[0].toLowerCase())).toBe(hashRecoveryCode(codes[0]));
    expect(hashRecoveryCode(codes[0].replace(/-/g, ' '))).toBe(hashRecoveryCode(codes[0]));
  });
});
