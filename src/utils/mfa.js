/* eslint-disable no-bitwise, no-restricted-syntax, no-continue */
const crypto = require('crypto');
const config = require('../config/config');
const { getMfaKeyRing, getCurrentMfaKey, getLegacyMfaSecrets } = require('./mfaKeys');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const base32Encode = (buffer) => {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
};

const base32Decode = (value) => {
  const cleaned = String(value || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/\s+/g, '');
  let bits = 0;
  let valueAccumulator = 0;
  const bytes = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error('Invalid base32 secret');
    valueAccumulator = (valueAccumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valueAccumulator >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
};

const generateTotpSecret = () => base32Encode(crypto.randomBytes(20));

const hotp = (secret, counter, digits = 6) => {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  counterBuffer.writeUInt32BE(counter >>> 0, 4);
  const digest = crypto.createHmac('sha1', base32Decode(secret)).update(counterBuffer).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary =
    ((digest[offset] & 127) << 24) |
    ((digest[offset + 1] & 255) << 16) |
    ((digest[offset + 2] & 255) << 8) |
    (digest[offset + 3] & 255);
  return String(binary % 10 ** digits).padStart(digits, '0');
};

/**
 * Verify a TOTP code and return the matching time-step so callers can reject
 * reuse of the same or an older step.
 * @param {string} secret
 * @param {string} token
 * @param {{time?: number, window?: number, step?: number, digits?: number}} [options]
 * @returns {number|null}
 */
const verifyTotp = (secret, token, { time = Date.now(), window = 1, step = 30, digits = 6 } = {}) => {
  const candidate = String(token || '').trim();
  if (candidate.length !== digits || !/^\d+$/.test(candidate)) return null;
  const current = Math.floor(time / 1000 / step);
  for (let offset = -window; offset <= window; offset += 1) {
    const counter = current + offset;
    if (counter < 0) continue;
    const expected = hotp(secret, counter, digits);
    const expectedBuffer = Buffer.from(expected);
    const candidateBuffer = Buffer.from(candidate);
    if (expectedBuffer.length === candidateBuffer.length && crypto.timingSafeEqual(expectedBuffer, candidateBuffer)) {
      return counter;
    }
  }
  return null;
};

const totpUri = ({ secret, accountName, issuer = config.mfa.issuer, digits = 6, period = 30 }) => {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
};

const normalizeRecoveryCode = (code) =>
  String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const recoveryDigest = (secret, code) =>
  crypto.createHmac('sha256', `admin-recovery:${secret}`).update(normalizeRecoveryCode(code)).digest('hex');

const hashRecoveryCode = (code) => {
  const current = getCurrentMfaKey();
  return `${current.id}:${recoveryDigest(current.secret, code)}`;
};

/**
 * Compare a submitted recovery code against versioned (current/previous key
 * ids) or legacy unversioned hashes. Returns the matching stored hash so the
 * caller can atomically consume it.
 * @param {string} code
 * @param {string[]} hashes
 * @returns {string|null}
 */
const matchRecoveryCode = (code, hashes = []) => {
  const candidates = [];
  for (const entry of getMfaKeyRing()) candidates.push({ id: entry.id, secret: entry.secret });
  for (const secret of getLegacyMfaSecrets()) candidates.push({ id: null, secret });

  for (const stored of hashes) {
    const separator = String(stored || '').indexOf(':');
    const hasId = separator > 0;
    const id = hasId ? stored.slice(0, separator) : null;
    const digest = hasId ? stored.slice(separator + 1) : stored;
    for (const candidate of candidates) {
      if (hasId && candidate.id !== id) continue;
      const expected = recoveryDigest(candidate.secret, code);
      const expectedBuffer = Buffer.from(expected);
      const actualBuffer = Buffer.from(digest);
      if (expectedBuffer.length === actualBuffer.length && crypto.timingSafeEqual(expectedBuffer, actualBuffer)) {
        return stored;
      }
    }
  }
  return null;
};

const generateRecoveryCodes = (count = 10) => {
  const codes = [];
  const seen = new Set();
  while (codes.length < count) {
    const raw = base32Encode(crypto.randomBytes(8));
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
    if (!seen.has(formatted)) {
      seen.add(formatted);
      codes.push(formatted);
    }
  }
  return codes;
};

module.exports = {
  base32Encode,
  base32Decode,
  generateTotpSecret,
  hotp,
  verifyTotp,
  totpUri,
  normalizeRecoveryCode,
  hashRecoveryCode,
  matchRecoveryCode,
  generateRecoveryCodes,
};
