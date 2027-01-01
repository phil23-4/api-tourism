const { normalizeSuccessBody, normalizeErrorBody } = require('../utils/v2Envelope');

/**
 * Normalize every JSON response under /v2 into one success/error envelope.
 * /v1 keeps its historical per-controller shapes and is never affected.
 *
 * JSON.stringify calls res.json for object bodies (including res.send(object)),
 * so wrapping res.json covers both explicit .json() calls and res.send(doc).
 * Empty responses (204) and non-JSON payloads (HTML unsubscribe pages) pass
 * through unchanged because they never reach res.json.
 */
const v2Envelope = (req, res, next) => {
  const originalJson = res.json.bind(res);
  // eslint-disable-next-line no-param-reassign
  res.json = function jsonWithV2Envelope(body) {
    const statusCode = this.statusCode || res.statusCode;
    const normalized = statusCode >= 400 ? normalizeErrorBody(body, statusCode) : normalizeSuccessBody(body);
    return originalJson(normalized);
  };
  next();
};

module.exports = v2Envelope;
