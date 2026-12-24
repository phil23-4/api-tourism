const crypto = require('crypto');

/**
 * Actor-scoped idempotency keys are stored as deterministic digests. This keeps
 * arbitrary client header text out of query objects and makes the persisted
 * domain key safe to index without exposing the supplied value.
 */
const hashIdempotencyKey = (value) => {
  if (value === null || value === undefined || value === '') return null;
  return crypto.createHash('sha256').update(String(value)).digest('hex');
};

module.exports = { hashIdempotencyKey };
