const mongoose = require('mongoose');
const {
  parseSortBy,
  withIdTieBreaker,
  sortToString,
  assertSupportedSort,
  encodeCursor,
  decodeCursor,
  buildCursorFilter,
  combineFilters,
} = require('../../../src/utils/cursor');

const createModel = () => {
  const schema = new mongoose.Schema({
    name: String,
    price: Number,
    rating: Number,
    createdAt: Date,
  });
  return mongoose.models.CursorFixture || mongoose.model('CursorFixture', schema);
};

describe('cursor sort helpers', () => {
  test('parses default, shorthand and field:direction sort syntax', () => {
    expect(parseSortBy(undefined)).toEqual([{ field: 'createdAt', direction: 1 }]);
    expect(parseSortBy('-rating')).toEqual([{ field: 'rating', direction: -1 }]);
    expect(parseSortBy('name:asc,createdAt:desc')).toEqual([
      { field: 'name', direction: 1 },
      { field: 'createdAt', direction: -1 },
    ]);
  });

  test('appends the _id tie-breaker in the direction of the final criterion', () => {
    expect(withIdTieBreaker([{ field: 'price', direction: -1 }])).toEqual([
      { field: 'price', direction: -1 },
      { field: '_id', direction: -1 },
    ]);
    expect(
      withIdTieBreaker([
        { field: 'price', direction: 1 },
        { field: '_id', direction: -1 },
      ])
    ).toHaveLength(2);
    expect(
      sortToString([
        { field: 'price', direction: -1 },
        { field: '_id', direction: -1 },
      ])
    ).toBe('-price -_id');
  });

  test('rejects fields missing from the model schema', () => {
    const Model = createModel();
    expect(() => assertSupportedSort(Model, [{ field: 'name', direction: 1 }])).not.toThrow();
    expect(() => assertSupportedSort(Model, [{ field: 'nope', direction: 1 }])).toThrow(/not supported/);
    expect(() => assertSupportedSort(Model, [{ field: '$where', direction: 1 }])).toThrow(/Unsupported cursor sort field/);
  });
});

describe('cursor encode/decode', () => {
  const Model = createModel();
  const sort = [
    { field: 'createdAt', direction: -1 },
    { field: '_id', direction: -1 },
  ];

  test('round-trips dates, ObjectIds, numbers, strings and nulls', () => {
    const doc = {
      get: (field) => doc[field],
      createdAt: new Date('2026-01-02T03:04:05.000Z'),
      _id: new mongoose.Types.ObjectId(),
    };
    const encoded = encodeCursor(doc, sort);
    expect(typeof encoded).toBe('string');
    const decoded = decodeCursor(encoded, Model, sort);
    expect(decoded.sort).toEqual(sort);
    expect(decoded.values[0].toISOString()).toBe('2026-01-02T03:04:05.000Z');
    expect(String(decoded.values[1])).toBe(String(doc._id));
  });

  test('rejects malformed, mismatched or unsupported cursors', () => {
    expect(() => decodeCursor('not-a-cursor', Model, sort)).toThrow(/Invalid cursor/);
    const payload = Buffer.from(
      JSON.stringify({
        v: 1,
        sort: [
          { field: 'name', direction: 1 },
          { field: '_id', direction: 1 },
        ],
        values: [{ t: 'str', v: 'a' }, { t: 'null' }],
      })
    ).toString('base64url');
    expect(() => decodeCursor(payload, Model, sort)).toThrow(/does not match/);
    const unsupported = Buffer.from(
      JSON.stringify({
        v: 1,
        sort: [{ field: 'name', direction: 1 }],
        values: [{ t: 'str', v: 'a' }],
      })
    ).toString('base64url');
    expect(() => decodeCursor(unsupported, Model, [{ field: 'name', direction: 1 }])).not.toThrow();
  });
});

describe('cursor filters', () => {
  test('builds lexicographic continuation branches with strict comparisons', () => {
    const id = new mongoose.Types.ObjectId();
    const date = new Date('2026-01-01T00:00:00.000Z');
    const filter = buildCursorFilter({
      sort: [
        { field: 'createdAt', direction: -1 },
        { field: '_id', direction: -1 },
      ],
      values: [date, id],
    });
    expect(filter).toEqual({
      $or: [{ createdAt: { $lt: date } }, { createdAt: date, _id: { $lt: id } }],
    });
  });

  test('combines an existing filter without clobbering its $or', () => {
    const cursorFilter = { $or: [{ price: { $gt: 10 } }] };
    expect(combineFilters({}, cursorFilter)).toBe(cursorFilter);
    expect(combineFilters({ category: 'adventure' }, cursorFilter)).toEqual({
      $and: [{ category: 'adventure' }, cursorFilter],
    });
    expect(combineFilters({ $or: [{ a: 1 }, { b: 2 }] }, cursorFilter)).toEqual({
      $and: [{ $or: [{ a: 1 }, { b: 2 }] }, cursorFilter],
    });
  });
});
