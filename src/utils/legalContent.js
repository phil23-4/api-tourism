/* eslint-disable security/detect-possible-timing-attacks */
const crypto = require('crypto');
const { LEGAL_DOCUMENT_DATA_MAX_BYTES, LEGAL_PLACEHOLDERS, BUSINESS_HOURS_TIMEZONE } = require('../config/legal');
const { dateKeyInTimeZone } = require('./productTime');

const PLACEHOLDER_PATTERN = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const FORBIDDEN_DATA_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

const sha256Hex = (value) => crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');

const formatBusinessHours = (businessHours) => {
  if (!businessHours || !Array.isArray(businessHours.schedule) || !businessHours.schedule.length) return null;
  const timezone = businessHours.timezone || BUSINESS_HOURS_TIMEZONE;
  const sorted = businessHours.schedule
    .slice()
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
    .map((entry) => ({
      day: entry.dayOfWeek,
      open: entry.open,
      close: entry.close,
      name: DAY_NAMES[entry.dayOfWeek - 1] || `Day ${entry.dayOfWeek}`,
    }));
  const groups = [];
  sorted.forEach((entry) => {
    const current = groups[groups.length - 1];
    if (current && current.open === entry.open && current.close === entry.close && entry.day === current.lastDay + 1) {
      current.lastDay = entry.day;
      current.names.push(entry.name);
    } else {
      groups.push({
        firstDay: entry.day,
        lastDay: entry.day,
        open: entry.open,
        close: entry.close,
        names: [entry.name],
      });
    }
  });
  const parts = groups.map((group) => {
    const label =
      group.names.length > 2 ? `${group.names[0]}-${group.names[group.names.length - 1]}` : group.names.join(' and ');
    return `${label} ${group.open}-${group.close}`;
  });
  return `${parts.join('; ')} (${timezone})`;
};

const getSettingPath = (settings, path) => {
  if (!settings) return null;
  return path.split('.').reduce((current, key) => {
    if (current === null || current === undefined) return null;
    return current[key];
  }, settings);
};

const placeholderValue = (token, context = {}) => {
  const { settings, document, effectiveAt, version } = context;
  if (token === 'platform.businessHours') {
    return formatBusinessHours(settings && settings.businessHours);
  }
  if (token === 'document.effectiveDate') {
    const date = effectiveAt || (document && document.effectiveAt);
    if (!date) return null;
    try {
      return dateKeyInTimeZone(date, BUSINESS_HOURS_TIMEZONE);
    } catch (error) {
      return null;
    }
  }
  if (token === 'document.version') {
    return version || (document && document.version) || null;
  }
  const definition = LEGAL_PLACEHOLDERS[token];
  if (!definition || !definition.path) return null;
  const value = getSettingPath(settings, definition.path);
  return typeof value === 'string' ? value.trim() : null;
};

/**
 * Replace {{token}} placeholders with values resolved from PlatformSettings and
 * the document metadata. Unknown or empty tokens are reported, never silently
 * dropped, so publishing can reject incomplete content.
 */
const resolveLegalPlaceholders = (markdown, context = {}) => {
  const unresolved = [];
  const body = String(markdown === null || markdown === undefined ? '' : markdown).replace(
    PLACEHOLDER_PATTERN,
    (match, token) => {
      const value = placeholderValue(token, context);
      if (value === null || value === undefined || String(value).trim() === '') {
        unresolved.push(token);
        return match;
      }
      return String(value);
    }
  );
  if (!unresolved.length && (body.includes('{{') || body.includes('}}'))) {
    unresolved.push('malformed-placeholder');
  }
  return { body, unresolvedTokens: [...new Set(unresolved)] };
};

const assertSafeDataValue = (value, depth) => {
  if (depth > 12) throw new TypeError('Legal document data is nested too deeply');
  if (value === null) return;
  if (Array.isArray(value)) {
    value.forEach((entry) => assertSafeDataValue(entry, depth + 1));
    return;
  }
  if (typeof value === 'object') {
    Object.keys(value).forEach((key) => {
      if (FORBIDDEN_DATA_KEYS.has(key) || key.startsWith('$') || key.includes('.')) {
        throw new TypeError(`Legal document data contains a forbidden key: ${key}`);
      }
      assertSafeDataValue(value[key], depth + 1);
    });
    return;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  throw new TypeError('Legal document data must contain only JSON-compatible values');
};

/**
 * Validate optional structured data stored on a legal document. The value must
 * be a JSON object with safe keys and bounded size; it is returned as a plain
 * cloned object so Mongoose never shares caller-owned references.
 */
const validateLegalDocumentData = (data) => {
  if (data === undefined || data === null) return null;
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('Legal document data must be an object or null');
  }
  assertSafeDataValue(data, 0);
  let serialized;
  try {
    serialized = JSON.stringify(data);
  } catch (error) {
    throw new TypeError('Legal document data must be JSON serialisable');
  }
  if (Buffer.byteLength(serialized, 'utf8') > LEGAL_DOCUMENT_DATA_MAX_BYTES) {
    throw new TypeError(`Legal document data must be at most ${LEGAL_DOCUMENT_DATA_MAX_BYTES} bytes`);
  }
  return JSON.parse(serialized);
};

module.exports = {
  sha256Hex,
  formatBusinessHours,
  resolveLegalPlaceholders,
  validateLegalDocumentData,
};
