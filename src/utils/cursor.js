const httpStatus = require('http-status');
const mongoose = require('mongoose');
const ApiError = require('./ApiError');

const CURSOR_VERSION = 1;
const MAX_CURSOR_LENGTH = 2048;
const SORT_SEGMENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isSafeSortField = (field) =>
  typeof field === 'string' &&
  field.length > 0 &&
  field.length <= 100 &&
  field.split('.').every((segment) => SORT_SEGMENT_PATTERN.test(segment));

const invalidCursor = (message = 'Invalid cursor') =>
  new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'INVALID_CURSOR');

/**
 * Parse the same sort syntax the offset pagination has always accepted:
 * `field:asc|desc`, comma-separated, or the shorthand `-field` for descending.
 */
const parseSortBy = (sortBy, defaultField = 'createdAt') => {
  const raw = typeof sortBy === 'string' && sortBy.trim() ? sortBy : defaultField;
  const sort = raw
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) => {
      if (token.startsWith('-')) return { field: token.slice(1), direction: -1 };
      const [field, order] = token.split(':');
      return { field, direction: order === 'desc' ? -1 : 1 };
    });
  if (!sort.length) sort.push({ field: defaultField, direction: 1 });
  return sort;
};

const withIdTieBreaker = (sort) => {
  const result = sort.slice();
  if (!result.some((criterion) => criterion.field === '_id')) {
    const last = result[result.length - 1];
    result.push({ field: '_id', direction: last ? last.direction : 1 });
  }
  return result;
};

const sortToString = (sort) => sort.map(({ field, direction }) => `${direction === -1 ? '-' : ''}${field}`).join(' ');

const assertSupportedSort = (Model, sort) => {
  sort.forEach(({ field }) => {
    if (!isSafeSortField(field)) throw invalidCursor('Unsupported cursor sort field');
    if (field === '_id') return;
    if (!Model.schema.path(field)) throw invalidCursor(`Sort field '${field}' is not supported with cursor pagination`);
  });
};

const encodeValue = (value) => {
  if (value === null || value === undefined) return { t: 'null' };
  if (value instanceof Date) return { t: 'date', v: value.toISOString() };
  if (value instanceof mongoose.Types.ObjectId || (value && value._bsontype === 'ObjectId')) {
    return { t: 'oid', v: String(value) };
  }
  if (typeof value === 'number') return Number.isFinite(value) ? { t: 'num', v: value } : { t: 'null' };
  if (typeof value === 'string') return { t: 'str', v: value };
  if (typeof value === 'boolean') return { t: 'bool', v: value };
  return { t: 'null' };
};

const decodeValue = (encoded) => {
  if (!encoded || typeof encoded !== 'object') throw invalidCursor();
  switch (encoded.t) {
    case 'null':
      return null;
    case 'date': {
      const date = new Date(encoded.v);
      if (Number.isNaN(date.getTime())) throw invalidCursor();
      return date;
    }
    case 'oid': {
      if (!mongoose.isValidObjectId(encoded.v)) throw invalidCursor();
      return new mongoose.Types.ObjectId(encoded.v);
    }
    case 'num':
      if (typeof encoded.v !== 'number' || !Number.isFinite(encoded.v)) throw invalidCursor();
      return encoded.v;
    case 'str':
      if (typeof encoded.v !== 'string') throw invalidCursor();
      return encoded.v;
    case 'bool':
      if (typeof encoded.v !== 'boolean') throw invalidCursor();
      return encoded.v;
    default:
      throw invalidCursor();
  }
};

const getFieldValue = (doc, field) => {
  const parts = field.split('.');
  if (doc && typeof doc.get === 'function' && parts.length === 1) return doc.get(parts[0]);
  return parts.reduce((value, part) => (value === null || value === undefined ? undefined : value[part]), doc);
};

const encodeCursor = (doc, sort) => {
  const payload = {
    v: CURSOR_VERSION,
    sort: sort.map(({ field, direction }) => ({ field, direction })),
    values: sort.map(({ field }) => encodeValue(getFieldValue(doc, field))),
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
};

const decodeCursor = (cursor, Model, expectedSort) => {
  if (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH) {
    throw invalidCursor();
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch (error) {
    throw invalidCursor();
  }
  if (
    !payload ||
    payload.v !== CURSOR_VERSION ||
    !Array.isArray(payload.sort) ||
    !Array.isArray(payload.values) ||
    payload.sort.length !== payload.values.length ||
    payload.sort.length !== expectedSort.length
  ) {
    throw invalidCursor();
  }

  const sort = payload.sort.map((entry, index) => {
    if (!entry || typeof entry.field !== 'string' || ![1, -1].includes(entry.direction)) throw invalidCursor();
    const expected = expectedSort[index];
    if (entry.field !== expected.field || entry.direction !== expected.direction) {
      throw invalidCursor('Cursor does not match the requested sort order');
    }
    return { field: entry.field, direction: entry.direction };
  });
  assertSupportedSort(Model, sort);

  return { sort, values: payload.values.map(decodeValue) };
};

/**
 * Build the lexicographic continuation filter for the encoded sort. Each branch
 * matches an earlier sort field for equality and the next field by strict
 * comparison; the final branch uses the unique _id tie-breaker.
 */
const buildCursorFilter = ({ sort, values }) => {
  const branches = sort.map((criterion, index) => {
    const branch = {};
    for (let i = 0; i < index; i += 1) {
      branch[sort[i].field] = values[i];
    }
    branch[criterion.field] = { [criterion.direction === 1 ? '$gt' : '$lt']: values[index] };
    return branch;
  });
  return branches.length === 1 ? branches[0] : { $or: branches };
};

const combineFilters = (filter, cursorFilter) => {
  const hasFilter = filter && Object.keys(filter).length > 0;
  return hasFilter ? { $and: [filter, cursorFilter] } : cursorFilter;
};

module.exports = {
  parseSortBy,
  withIdTieBreaker,
  sortToString,
  assertSupportedSort,
  encodeCursor,
  decodeCursor,
  buildCursorFilter,
  combineFilters,
  invalidCursor,
  _internal: { encodeValue, decodeValue, getFieldValue },
};
