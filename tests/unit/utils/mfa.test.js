const {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  verifyTotp,
  totpUri,
  generateRecoveryCodes,
  hashRecoveryCode,
  matchRecoveryCode,
} = require('../../../src/utils/mfa');
const config = require('../../../src/config/config');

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
    expect(matchRecoveryCode(codes[0].replace(/-/g, ' '), [hashRecoveryCode(codes[0])])).toBe(hashRecoveryCode(codes[0]));
  });

  test('verifies recovery codes from previous key ids and unversioned legacy hashes after rotation', () => {
    const original = {
      id: config.mfa.encryptionKeyId,
      key: config.mfa.encryptionKey,
      previous: config.mfa.previousEncryptionKeys,
    };
    try {
      const code = generateRecoveryCodes()[0];
      const oldHash = hashRecoveryCode(code);
      // Simulate a hash created before key ids existed by stripping the prefix.
      const legacyHash = oldHash.split(':').slice(1).join(':');
      config.mfa.encryptionKeyId = 'v2';
      config.mfa.encryptionKey = 'another-independent-mfa-key-0123456789abcdef';
      config.mfa.previousEncryptionKeys = { [original.id]: original.key };
      expect(matchRecoveryCode(code, [oldHash])).toBe(oldHash);
      expect(matchRecoveryCode(code, [legacyHash])).toBe(legacyHash);
      expect(matchRecoveryCode('WRONG-CODE', [oldHash])).toBeNull();
    } finally {
      config.mfa.encryptionKeyId = original.id;
      config.mfa.encryptionKey = original.key;
      config.mfa.previousEncryptionKeys = original.previous;
    }
  });
});
