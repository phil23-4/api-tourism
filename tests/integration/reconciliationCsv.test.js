const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, SettlementEntry, SettlementReport } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const HEADER = 'providerTransactionId,type,amountMinor,currency,status,occurredAt,feeMinor,reference';
const PERIOD = {
  periodStart: '2026-01-01T00:00:00.000Z',
  periodEnd: '2026-02-01T00:00:00.000Z',
};

const uploadCsv = (content, options = {}) => {
  const req = request(app)
    .post('/v1/admin/reconciliation/imports/csv')
    .set('Authorization', `Bearer ${options.token || adminAccessToken}`);
  if (options.idempotencyKey) req.set('Idempotency-Key', options.idempotencyKey);
  req.field('provider', options.provider || 'stripe');
  req.field('periodStart', options.periodStart || PERIOD.periodStart);
  req.field('periodEnd', options.periodEnd || PERIOD.periodEnd);
  if (options.source !== undefined) req.field('source', options.source);
  if (content !== null) {
    req.attach('file', Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'), {
      filename: options.filename || 'settlement.csv',
      contentType: options.contentType || 'text/csv',
    });
  }
  return req;
};

describe('CSV reconciliation imports', () => {
  beforeEach(async () => {
    await insertUsers([admin, userOne]);
  });

  test('imports UTF-8 CSV with BOM, CRLF, quoting, leading-zero IDs, and optional fields', async () => {
    const invoice =
      `\uFEFF${HEADER}\r\n` +
      '"pay_000123",payment,1250,USD,settled,2026-01-15T10:00:00+02:00,75,"Booking, January"\r\n' +
      'pay_000124,refund,500,USD,settled,2026-01-16T09:00:00.000Z,,"Line one\nLine two"\r\n' +
      'payout_000001,payout,700,USD,pending,2026-01-17T00:00:00Z,0,\r\n';

    const res = await uploadCsv(invoice, { source: 'stripe-january-export.csv' }).expect(httpStatus.CREATED);
    expect(res.body.report).toMatchObject({
      provider: 'stripe',
      source: 'stripe-january-export.csv',
      rowCount: 3,
      status: 'imported',
      checksum: expect.stringMatching(/^[a-f0-9]{64}$/),
      fileSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(res.body.report.metadata).toMatchObject({ sourceFormat: 'csv' });

    const entries = await SettlementEntry.find({ report: res.body.report.id }).sort({ providerTransactionId: 1 });
    expect(entries).toHaveLength(3);
    const payment = entries.find((entry) => entry.providerTransactionId === 'pay_000123');
    expect(payment).toMatchObject({
      type: 'payment',
      amountMinor: 1250,
      currency: 'USD',
      status: 'settled',
      feeMinor: 75,
      reference: 'Booking, January',
      provider: 'stripe',
    });
    expect(payment.occurredAt.toISOString()).toBe('2026-01-15T08:00:00.000Z');
    const refund = entries.find((entry) => entry.providerTransactionId === 'pay_000124');
    expect(refund).toMatchObject({ type: 'refund', feeMinor: 0, reference: 'Line one\nLine two' });
    const payout = entries.find((entry) => entry.providerTransactionId === 'payout_000001');
    expect(payout).toMatchObject({ type: 'payout', feeMinor: 0, reference: null });
    expect(await AuditEvent.countDocuments({ action: 'reconciliation.imported' })).toBe(1);

    const duplicate = await uploadCsv(invoice).expect(httpStatus.CONFLICT);
    expect(duplicate.body.errorCode).toBe('SETTLEMENT_REPORT_DUPLICATE');
  });

  test('accepts files containing only the required columns', async () => {
    const csv = `providerTransactionId,type,amountMinor,currency,status,occurredAt
pay_required_only,payment,1000,USD,settled,2026-01-20T12:00:00Z`;
    const res = await uploadCsv(csv).expect(httpStatus.CREATED);
    const entry = await SettlementEntry.findOne({ report: res.body.report.id });
    expect(entry).toMatchObject({ providerTransactionId: 'pay_required_only', feeMinor: 0, reference: null });
  });

  test('returns row-level errors and imports nothing when any row is invalid', async () => {
    const csv = `${HEADER}
bad_amount,payment,12.50,USD,settled,2026-01-15T00:00:00Z,,
bad_currency,payment,100,EUR,settled,2026-01-15T00:00:00Z,,
bad_type,transfer,100,USD,settled,2026-01-15T00:00:00Z,,
bad_status,payment,100,USD,unknown,2026-01-15T00:00:00Z,,
bad_time,payment,100,USD,settled,2026-01-15 00:00:00,,
outside_period,payment,100,USD,settled,2026-02-01T00:00:00Z,,
valid_once,payment,100,USD,settled,2026-01-15T00:00:00Z,,
valid_once,payment,100,USD,settled,2026-01-16T00:00:00Z,,
short_row
`;
    const res = await uploadCsv(csv).expect(httpStatus.BAD_REQUEST);
    expect(res.body.errorCode).toBe('RECONCILIATION_CSV_INVALID');
    const codes = res.body.details.errors.map((error) => error.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'INVALID_AMOUNT',
        'INVALID_CURRENCY',
        'INVALID_TYPE',
        'INVALID_STATUS',
        'INVALID_TIMESTAMP',
        'OUTSIDE_PERIOD',
        'DUPLICATE_ROW',
        'WRONG_COLUMN_COUNT',
      ])
    );
    expect(res.body.details.errors.find((error) => error.code === 'INVALID_AMOUNT')).toMatchObject({
      row: 2,
      column: 'amountMinor',
    });
    expect(await SettlementReport.countDocuments()).toBe(0);
    expect(await SettlementEntry.countDocuments()).toBe(0);
  });

  test('rejects missing, unknown, and duplicate columns and empty data sets', async () => {
    const missing = await uploadCsv(
      'providerTransactionId,type,amountMinor,currency,status\nx,payment,100,USD,settled'
    ).expect(httpStatus.BAD_REQUEST);
    expect(missing.body.details.errors.map((error) => error.code)).toContain('REQUIRED_COLUMN_MISSING');

    const headerError = await uploadCsv(
      `${HEADER},extra,extra\nx,payment,100,USD,settled,2026-01-15T00:00:00Z,,,extra,extra`
    ).expect(httpStatus.BAD_REQUEST);
    expect(headerError.body.details.errors.map((error) => error.code)).toEqual(
      expect.arrayContaining(['UNKNOWN_COLUMN', 'DUPLICATE_COLUMN'])
    );

    const empty = await uploadCsv(`${HEADER}\n`).expect(httpStatus.BAD_REQUEST);
    expect(empty.body.details.errors[0].code).toBe('NO_DATA_ROWS');

    const blank = await uploadCsv('').expect(httpStatus.BAD_REQUEST);
    expect(blank.body.details.errors[0].code).toBe('EMPTY_FILE');
  });

  test('rejects malformed quoting, invalid UTF-8, and control characters', async () => {
    const quote = await uploadCsv(`${HEADER}\n"unterminated,payment,100,USD,settled,2026-01-15T00:00:00Z,,`).expect(
      httpStatus.BAD_REQUEST
    );
    expect(quote.body.details.errors[0].code).toBe('INVALID_QUOTING');

    const afterQuote = await uploadCsv(`${HEADER}\n"x"tail,payment,100,USD,settled,2026-01-15T00:00:00Z,,`).expect(
      httpStatus.BAD_REQUEST
    );
    expect(afterQuote.body.details.errors[0].code).toBe('INVALID_QUOTING');

    const invalidUtf8 = await uploadCsv(Buffer.from([0xff, 0xfe, 0x00, 0x41])).expect(httpStatus.BAD_REQUEST);
    expect(invalidUtf8.body.details.errors[0].code).toBe('INVALID_ENCODING');

    const control = await uploadCsv(`${HEADER}\nbad\u0000id,payment,100,USD,settled,2026-01-15T00:00:00Z,,`).expect(
      httpStatus.BAD_REQUEST
    );
    expect(control.body.details.errors[0].code).toBe('CONTROL_CHARACTER');

    const quotedControl = await uploadCsv(`${HEADER}\n"bad\u0000id",payment,100,USD,settled,2026-01-15T00:00:00Z,,`).expect(
      httpStatus.BAD_REQUEST
    );
    expect(quotedControl.body.details.errors[0].code).toBe('CONTROL_CHARACTER');
  });

  test('rejects files above the 5,000 row limit without importing', async () => {
    const rows = Array.from({ length: 5001 }, (_, index) => `row_${index},payment,100,USD,settled,2026-01-15T00:00:00Z,,`);
    const res = await uploadCsv(`${HEADER}\n${rows.join('\n')}`).expect(httpStatus.BAD_REQUEST);
    expect(res.body.details.errors[0].code).toBe('TOO_MANY_ROWS');
    expect(await SettlementReport.countDocuments()).toBe(0);
  });

  test('replays an idempotent upload and rejects a reused key with different file content', async () => {
    const csv = `${HEADER}\npay_idem,payment,100,USD,settled,2026-01-15T00:00:00Z,,`;
    const first = await uploadCsv(csv, { idempotencyKey: 'reconcile-csv-1' }).expect(httpStatus.CREATED);
    const replay = await uploadCsv(csv, { idempotencyKey: 'reconcile-csv-1' }).expect(httpStatus.CREATED);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.report.id).toBe(first.body.report.id);
    expect(await SettlementReport.countDocuments()).toBe(1);

    const changed = await uploadCsv(csv.replace('pay_idem', 'pay_idem_2'), {
      idempotencyKey: 'reconcile-csv-1',
    }).expect(httpStatus.CONFLICT);
    expect(changed.body.errorCode).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  test('requires reconciliation manage permission and a CSV file', async () => {
    await uploadCsv(`${HEADER}\npay_denied,payment,100,USD,settled,2026-01-15T00:00:00Z,,`, {
      token: userOneAccessToken,
    }).expect(httpStatus.FORBIDDEN);

    const missingFile = await uploadCsv(null).expect(httpStatus.BAD_REQUEST);
    expect(missingFile.body.errorCode).toBe('RECONCILIATION_CSV_FILE_REQUIRED');

    const wrongType = await uploadCsv('{}', { contentType: 'application/json' }).expect(httpStatus.UNSUPPORTED_MEDIA_TYPE);
    expect(wrongType.body.errorCode).toBe('UNSUPPORTED_MEDIA_TYPE');
  });
});
