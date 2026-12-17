const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const readPath = (source, path) => {
  const parts = String(path).split('.');
  let value = source;
  const valid = parts.every((part) => {
    if (['__proto__', 'prototype', 'constructor'].includes(part)) return false;
    if (value === null || value === undefined || !Object.prototype.hasOwnProperty.call(Object(value), part)) {
      return false;
    }
    value = value[part];
    return true;
  });
  return valid ? value : undefined;
};

const stringify = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

/**
 * Substitute `{{path}}` (escaped for HTML) and `{{{path}}}` (raw) placeholders.
 * There is deliberately no expression evaluation or template code.
 * @param {string} template
 * @param {Object} variables
 * @param {{htmlEscape?: boolean}} [options]
 * @returns {string}
 */
const interpolate = (template, variables = {}, { htmlEscape = false } = {}) =>
  String(template || '').replace(
    /\{\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}\}|\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g,
    (match, rawPath, escapedPath) => {
      const path = rawPath || escapedPath;
      const value = stringify(readPath(variables, path));
      if (rawPath) return value;
      return htmlEscape ? escapeHtml(value) : value;
    }
  );

module.exports = { interpolate, escapeHtml, readPath };
