const httpStatus = require('http-status');
const { codeForStatus } = require('./errorCodes');

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Mongoose documents are serialized lazily by Express. Keep them intact as the
// payload; only plain objects can be v1 response envelopes.
const isMongooseDocument = (value) =>
  isObject(value) &&
  typeof value.toJSON === 'function' &&
  (value.$__ != null || (value.constructor && value.constructor.modelName));

const attachMeta = (envelope, meta) => {
  const cleaned = {};
  Object.entries(meta || {}).forEach(([key, value]) => {
    if (value !== undefined) cleaned[key] = value;
  });
  if (Object.keys(cleaned).length) return { ...envelope, meta: cleaned };
  return envelope;
};

const flattenMetaExtras = (extras) => {
  const meta = {};
  Object.entries(extras).forEach(([key, value]) => {
    if (key === 'meta' && isObject(value)) Object.assign(meta, value);
    else meta[key] = value;
  });
  return meta;
};

/**
 * Detect the paginated-object shape used by the list endpoints. Page mode
 * carries page/limit/totalPages/totalResults; cursor mode carries limit and
 * nextCursor. Any additional fields (for example ledger totals) are kept as
 * top-level meta fields.
 */
const paginationFrom = (value) => {
  if (!isObject(value) || isMongooseDocument(value) || !Array.isArray(value.results)) return null;

  const pageKeys = ['page', 'limit', 'totalPages', 'totalResults'];
  const cursorKeys = ['limit', 'nextCursor'];
  const isPageMode = pageKeys.every((key) => hasOwn(value, key));
  const isCursorMode = cursorKeys.every((key) => hasOwn(value, key));
  if (!isPageMode && !isCursorMode) return null;

  const pagination = {};
  (isPageMode ? pageKeys : cursorKeys).forEach((key) => {
    pagination[key] = value[key];
  });
  const extras = {};
  Object.keys(value).forEach((key) => {
    if (key !== 'results' && !hasOwn(pagination, key)) extras[key] = value[key];
  });
  return { pagination, extras };
};

const normalizeResourceFields = (rest) => {
  if (hasOwn(rest, 'data')) {
    const { data, ...extras } = rest;
    return attachMeta({ status: 'success', data }, flattenMetaExtras(extras));
  }

  if (Array.isArray(rest.results)) {
    const { results, ...extras } = rest;
    return attachMeta({ status: 'success', data: results }, extras);
  }

  const metaKeys = ['message', 'meta', 'links'];
  const resourceKeys = Object.keys(rest).filter((key) => !metaKeys.includes(key));
  const meta = flattenMetaExtras(Object.fromEntries(Object.entries(rest).filter(([key]) => metaKeys.includes(key))));

  if (resourceKeys.length === 0) return attachMeta({ status: 'success', data: null }, meta);

  if (resourceKeys.length === 1) {
    const [key] = resourceKeys;
    const value = rest[key];
    const paginated = paginationFrom(value);
    if (paginated) {
      return attachMeta(
        { status: 'success', data: value.results },
        { ...paginated.extras, ...meta, pagination: paginated.pagination }
      );
    }
    return attachMeta({ status: 'success', data: value }, meta);
  }

  // Several resource fields (for example payment + clientSecret) stay together
  // under data so no field is lost or promoted to an unintended location.
  const data = {};
  resourceKeys.forEach((key) => {
    data[key] = rest[key];
  });
  return attachMeta({ status: 'success', data }, meta);
};

/**
 * Convert a v1 success body into the v2 envelope:
 *   { status: 'success', data, meta? }
 */
const normalizeSuccessBody = (body) => {
  if (body === undefined || body === null) return { status: 'success', data: null };
  if (Array.isArray(body) || isMongooseDocument(body) || typeof body !== 'object') {
    return { status: 'success', data: body };
  }

  if (body.status === 'success') {
    const rest = { ...body };
    delete rest.status;
    return normalizeResourceFields(rest);
  }

  const keys = Object.keys(body);
  if (hasOwn(body, 'data') && keys.every((key) => ['data', 'message', 'meta', 'links'].includes(key))) {
    const { data, ...extras } = body;
    return attachMeta({ status: 'success', data }, flattenMetaExtras(extras));
  }

  // Raw documents without a status marker (for example Lean results).
  return { status: 'success', data: body };
};

/**
 * Convert any error body into the v2 envelope:
 *   { status: 'fail'|'error', error: { code, message, details?, stack? } }
 */
const normalizeErrorBody = (body, statusCode) => {
  let source = body;
  if (isMongooseDocument(source)) source = source.toJSON();
  if (!isObject(source)) {
    source = { message: typeof source === 'string' ? source : undefined };
  }
  const error = {
    code: source.errorCode || codeForStatus(statusCode),
    message: source.message || httpStatus[statusCode] || 'Request failed',
  };
  if (source.details !== undefined) error.details = source.details;
  if (source.stack !== undefined) error.stack = source.stack;
  return {
    status: statusCode >= 500 ? 'error' : 'fail',
    error,
  };
};

module.exports = {
  normalizeSuccessBody,
  normalizeErrorBody,
  _internal: { attachMeta, flattenMetaExtras, paginationFrom },
};
