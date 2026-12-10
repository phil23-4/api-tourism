/**
 * Parse selected multipart text fields that carry JSON payloads.
 *
 * Multer leaves every non-file field as a string, so arrays and objects sent
 * through `multipart/form-data` must be decoded before Joi validation.
 * Invalid JSON is left untouched so the validation middleware reports a
 * useful type error instead of a parse error.
 *
 * @param {string[]} fields
 * @returns {import('express').RequestHandler}
 */
const parseJsonFields =
  (fields = []) =>
  (req, res, next) => {
    if (!req.body) return next();

    fields.forEach((field) => {
      const value = req.body[field];
      if (typeof value !== 'string') return;

      const trimmed = value.trim();
      if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return;

      try {
        req.body[field] = JSON.parse(trimmed);
      } catch (error) {
        // Leave the original string in place; Joi will reject it with a type error.
      }
    });

    return next();
  };

module.exports = parseJsonFields;
