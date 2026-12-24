/* eslint-disable no-restricted-syntax */
const crypto = require('crypto');
const { getCurrentMfaKey, getMfaKeyRing, getLegacyMfaSecrets } = require('./mfaKeys');

const encryptWithKey = (key, plaintext) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
};

const decryptWithKey = (key, iv, tag, ciphertext) => {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
};

/**
 * Encrypt a small secret with AES-256-GCM using the current MFA key. The
 * returned value is `keyId.iv.tag.ciphertext`; the key id enables a versioned
 * keyring so old credentials remain readable while a new key is rolled out.
 * @param {string} plaintext
 * @returns {string}
 */
const encryptSecret = (plaintext) => {
  const entry = getCurrentMfaKey();
  return `${entry.id}.${encryptWithKey(entry.key, plaintext)}`;
};

/**
 * @param {string} payload
 * @returns {string}
 */
const decryptSecret = (payload) => {
  const parts = String(payload || '').split('.');
  if (parts.length === 4) {
    const [id, iv, tag, ciphertext] = parts;
    const key = getMfaKeyRing().find((entry) => entry.id === id);
    if (!key) throw new Error('Unknown encrypted secret key version');
    return decryptWithKey(key.key, iv, tag, ciphertext);
  }
  if (parts.length === 3) {
    const [iv, tag, ciphertext] = parts;
    let lastError;
    for (const secret of getLegacyMfaSecrets()) {
      try {
        return decryptWithKey(crypto.createHash('sha256').update(`admin-mfa:${secret}`).digest(), iv, tag, ciphertext);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('Malformed encrypted secret');
  }
  throw new Error('Malformed encrypted secret');
};

const secretUsesCurrentKey = (payload) => {
  const parts = String(payload || '').split('.');
  return parts.length === 4 && parts[0] === getCurrentMfaKey().id;
};

/** Unversioned ciphertext or an old key id should be rewritten. */
const secretNeedsReencryption = (payload) => !secretUsesCurrentKey(payload);

module.exports = { encryptSecret, decryptSecret, secretNeedsReencryption, secretUsesCurrentKey };
