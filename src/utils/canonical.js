const crypto = require('crypto');

/**
 * Stable representation used for approval snapshots. Object keys are sorted
 * recursively so semantically identical payloads produce the same digest.
 * @param {*} value
 * @returns {*}
 */
const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value.toHexString === 'function') return value.toHexString();
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .reduce((result, key) => ({ ...result, [key]: canonicalize(value[key]) }), {});
  }
  return value;
};

const canonicalString = (value) => JSON.stringify(canonicalize(value));

const hashCanonical = (value) => crypto.createHash('sha256').update(canonicalString(value)).digest('hex');

module.exports = { canonicalize, canonicalString, hashCanonical };
