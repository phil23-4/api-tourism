const crypto = require('crypto');
const { encryptSecret, decryptSecret, secretNeedsReencryption } = require('../../../src/utils/secretBox');
const config = require('../../../src/config/config');

describe('secretBox', () => {
  test('encrypts with a random IV, writes the current key id, and authenticates tampering', () => {
    const first = encryptSecret('totp-secret');
    const second = encryptSecret('totp-secret');
    expect(first).not.toBe(second);
    expect(decryptSecret(first)).toBe('totp-secret');
    expect(decryptSecret(second)).toBe('totp-secret');
    const [keyId, iv, tag, ciphertext] = first.split('.');
    expect(keyId).toBe(config.mfa.encryptionKeyId);
    expect(secretNeedsReencryption(first)).toBe(false);
    const tamperedTag = `${tag[0] === 'A' ? 'B' : 'A'}${tag.slice(1)}`;
    expect(() => decryptSecret(`${keyId}.${iv}.${tamperedTag}.${ciphertext}`)).toThrow();
  });

  test('decrypts old-key and unversioned credentials through a versioned key rotation', () => {
    const original = {
      id: config.mfa.encryptionKeyId,
      key: config.mfa.encryptionKey,
      previous: config.mfa.previousEncryptionKeys,
      jwt: config.jwt.secret,
    };
    try {
      const oldCiphertext = encryptSecret('rotation-secret');
      const legacyKey = crypto.createHash('sha256').update(`admin-mfa:${original.key}`).digest();
      const iv = crypto.randomBytes(12);
      const legacyCipher = crypto.createCipheriv('aes-256-gcm', legacyKey, iv);
      const legacyBody = Buffer.concat([legacyCipher.update('rotation-secret', 'utf8'), legacyCipher.final()]);
      const oldUnversioned = `${iv.toString('base64url')}.${legacyCipher
        .getAuthTag()
        .toString('base64url')}.${legacyBody.toString('base64url')}`;
      config.mfa.encryptionKeyId = 'v2';
      config.mfa.encryptionKey = 'new-independent-mfa-key-value-0123456789';
      config.mfa.previousEncryptionKeys = { [original.id]: original.key };
      config.jwt.secret = 'rotated-jwt-secret-value-does-not-affect-mfa';

      expect(decryptSecret(oldCiphertext)).toBe('rotation-secret');
      expect(decryptSecret(oldUnversioned)).toBe('rotation-secret');
      const newCiphertext = encryptSecret('rotation-secret');
      expect(newCiphertext.startsWith('v2.')).toBe(true);
      expect(decryptSecret(newCiphertext)).toBe('rotation-secret');
      expect(secretNeedsReencryption(oldCiphertext)).toBe(true);
    } finally {
      config.mfa.encryptionKeyId = original.id;
      config.mfa.encryptionKey = original.key;
      config.mfa.previousEncryptionKeys = original.previous;
      config.jwt.secret = original.jwt;
    }
  });
});
