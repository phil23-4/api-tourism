const { encryptSecret, decryptSecret } = require('../../../src/utils/secretBox');

describe('secretBox', () => {
  test('encrypts with a random IV and authenticates tampering', () => {
    const first = encryptSecret('totp-secret');
    const second = encryptSecret('totp-secret');
    expect(first).not.toBe(second);
    expect(decryptSecret(first)).toBe('totp-secret');
    expect(decryptSecret(second)).toBe('totp-secret');
    const [iv, tag, ciphertext] = first.split('.');
    const tamperedTag = `${tag[0] === 'A' ? 'B' : 'A'}${tag.slice(1)}`;
    expect(() => decryptSecret(`${iv}.${tamperedTag}.${ciphertext}`)).toThrow();
  });
});
