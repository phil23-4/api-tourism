const crypto = require('crypto');
const config = require('../config/config');

const key = () => crypto.createHash('sha256').update(`admin-mfa:${config.mfa.encryptionKey}`).digest();

/**
 * Encrypt a small secret with AES-256-GCM. The returned value contains the
 * random IV, authentication tag, and ciphertext so each secret is unique.
 * @param {string} plaintext
 * @returns {string}
 */
const encryptSecret = (plaintext) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
};

/**
 * @param {string} payload
 * @returns {string}
 */
const decryptSecret = (payload) => {
  const [iv, tag, ciphertext] = String(payload || '').split('.');
  if (!iv || !tag || !ciphertext) throw new Error('Malformed encrypted secret');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
};

module.exports = { encryptSecret, decryptSecret };
