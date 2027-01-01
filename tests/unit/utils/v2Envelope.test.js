const { normalizeSuccessBody, normalizeErrorBody } = require('../../../src/utils/v2Envelope');

describe('v2 success envelope normalization', () => {
  test('unwraps a single resource key into data', () => {
    expect(normalizeSuccessBody({ status: 'success', tour: { id: 't1' } })).toEqual({
      status: 'success',
      data: { id: 't1' },
    });
  });

  test('keeps multiple resource fields together under data', () => {
    expect(normalizeSuccessBody({ status: 'success', payment: { id: 'p1' }, clientSecret: 'secret' })).toEqual({
      status: 'success',
      data: { payment: { id: 'p1' }, clientSecret: 'secret' },
    });
  });

  test('normalizes status:success + data and message + data shapes', () => {
    expect(normalizeSuccessBody({ status: 'success', data: { id: 'p1' } })).toEqual({
      status: 'success',
      data: { id: 'p1' },
    });
    expect(normalizeSuccessBody({ message: 'Tour Updated Successfully!', data: { id: 't1' } })).toEqual({
      status: 'success',
      data: { id: 't1' },
      meta: { message: 'Tour Updated Successfully!' },
    });
  });

  test('moves message-only responses into meta with null data', () => {
    expect(normalizeSuccessBody({ status: 'success', message: 'Verification email sent' })).toEqual({
      status: 'success',
      data: null,
      meta: { message: 'Verification email sent' },
    });
  });

  test('promotes page pagination fields into meta.pagination', () => {
    expect(
      normalizeSuccessBody({
        status: 'success',
        tour: {
          results: [{ id: 't1' }],
          page: 2,
          limit: 10,
          totalPages: 3,
          totalResults: 25,
        },
      })
    ).toEqual({
      status: 'success',
      data: [{ id: 't1' }],
      meta: { pagination: { page: 2, limit: 10, totalPages: 3, totalResults: 25 } },
    });
  });

  test('promotes cursor pagination fields into meta.pagination', () => {
    expect(
      normalizeSuccessBody({
        status: 'success',
        tour: { results: [{ id: 't1' }], limit: 2, nextCursor: 'cursor-token' },
      })
    ).toEqual({
      status: 'success',
      data: [{ id: 't1' }],
      meta: { pagination: { limit: 2, nextCursor: 'cursor-token' } },
    });
  });

  test('keeps extra paginated fields (ledger totals) in meta', () => {
    expect(
      normalizeSuccessBody({
        status: 'success',
        ledger: {
          results: [],
          page: 1,
          limit: 10,
          totalPages: 0,
          totalResults: 0,
          totals: { USD: 10 },
        },
      })
    ).toEqual({
      status: 'success',
      data: [],
      meta: { totals: { USD: 10 }, pagination: { page: 1, limit: 10, totalPages: 0, totalResults: 0 } },
    });
  });

  test('normalizes top-level results/cursor shapes (inbox and geo lists)', () => {
    expect(normalizeSuccessBody({ status: 'success', results: [{ id: 'i1' }], nextCursor: null, unreadCount: 2 })).toEqual({
      status: 'success',
      data: [{ id: 'i1' }],
      meta: { nextCursor: null, unreadCount: 2 },
    });
    expect(normalizeSuccessBody({ status: 'success', results: 2, destination: [{ id: 'd1' }, { id: 'd2' }] })).toEqual({
      status: 'success',
      data: { results: 2, destination: [{ id: 'd1' }, { id: 'd2' }] },
    });
  });

  test('wraps raw documents, arrays and primitives as data', () => {
    const raw = { id: 'd1', name: 'Victoria Falls' };
    expect(normalizeSuccessBody(raw)).toEqual({ status: 'success', data: raw });
    expect(normalizeSuccessBody({ user: { id: 'u1' }, tokens: { access: 'a' } })).toEqual({
      status: 'success',
      data: { user: { id: 'u1' }, tokens: { access: 'a' } },
    });
    expect(normalizeSuccessBody([{ id: 'a' }])).toEqual({ status: 'success', data: [{ id: 'a' }] });
    expect(normalizeSuccessBody('OK')).toEqual({ status: 'success', data: 'OK' });
    expect(normalizeSuccessBody(null)).toEqual({ status: 'success', data: null });
  });

  test('treats a Mongoose-like document as a raw payload even when it has a status field', () => {
    const doc = {
      status: 'success',
      id: 'd1',
      toJSON() {
        return { id: 'd1', status: 'success' };
      },
      $__: {},
    };
    expect(normalizeSuccessBody(doc)).toEqual({ status: 'success', data: doc });
  });
});

describe('v2 error envelope normalization', () => {
  test('normalizes a validation error with details', () => {
    expect(
      normalizeErrorBody(
        { code: 400, errorCode: 'VALIDATION_ERROR', message: 'bad input', details: [{ field: 'page' }] },
        400
      )
    ).toEqual({
      status: 'fail',
      error: {
        code: 'VALIDATION_ERROR',
        message: 'bad input',
        details: [{ field: 'page' }],
      },
    });
  });

  test('falls back to a status-derived code and 5xx status', () => {
    expect(normalizeErrorBody({ message: 'boom' }, 500)).toEqual({
      status: 'error',
      error: { code: 'INTERNAL_ERROR', message: 'boom' },
    });
  });

  test('handles non-object error bodies', () => {
    expect(normalizeErrorBody('nope', 503)).toEqual({
      status: 'error',
      error: { code: 'SERVICE_UNAVAILABLE', message: 'nope' },
    });
  });
});
