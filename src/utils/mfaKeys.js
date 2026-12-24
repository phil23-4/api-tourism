/* eslint-disable no-restricted-syntax, no-continue */
const crypto = require('crypto');
const config = require('../config/config');

const deriveKey = (secret) =>
  Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(secret), Buffer.from('zim-tourism-admin-mfa'), Buffer.from('encryption'), 32)
  );

/** @returns {Array<{id: string, secret: string, key: Buffer}>} current key first */
const getMfaKeyRing = () => {
  const entries = [
    {
      id: config.mfa.encryptionKeyId || 'v1',
      secret: config.mfa.encryptionKey,
      key: deriveKey(config.mfa.encryptionKey),
    },
  ];
  for (const [id, secret] of Object.entries(config.mfa.previousEncryptionKeys || {})) {
    if (id === entries[0].id) continue;
    entries.push({ id, secret, key: deriveKey(secret) });
  }
  return entries;
};

const getCurrentMfaKey = () => getMfaKeyRing()[0];

/**
 * Unversioned ciphertext and recovery hashes came from the JWT-secret fallback
 * or a pre-rotation key. Try the current/previous ring and the JWT-derived
 * legacy key so existing credentials survive upgrade and rotation.
 */
const getLegacyMfaSecrets = () => {
  const secrets = [config.mfa.encryptionKey, ...Object.values(config.mfa.previousEncryptionKeys || {}), config.jwt.secret];
  return [...new Set(secrets.filter(Boolean))];
};

module.exports = { getMfaKeyRing, getCurrentMfaKey, getLegacyMfaSecrets };
