/* eslint-disable no-continue, no-restricted-syntax */
const crypto = require('crypto');
const httpStatus = require('http-status');
const { TextDecoder } = require('util');
const ApiError = require('./ApiError');

const MAX_ROWS = 5000;
const MAX_CELL_LENGTH = 4096;
const MAX_ERRORS = 100;
const REQUIRED_COLUMNS = ['providerTransactionId', 'type', 'amountMinor', 'currency', 'status', 'occurredAt'];
const OPTIONAL_COLUMNS = ['feeMinor', 'reference'];
const COLUMNS = [...REQUIRED_COLUMNS, ...OPTIONAL_COLUMNS];
const TYPES = ['payment', 'refund', 'payout'];
const CURRENCIES = ['USD', 'ZiG'];
const STATUSES = ['settled', 'pending', 'reversed', 'failed'];

class CsvSyntaxError extends Error {
  constructor(message, { row = null, column = null, code = 'CSV_SYNTAX_ERROR' } = {}) {
    super(message);
    this.details = [{ row, column, code, message }];
  }
}

const invalidCsv = (details, message = 'Reconciliation CSV is invalid') => {
  const error = new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'RECONCILIATION_CSV_INVALID');
  error.details = { errors: details.slice(0, MAX_ERRORS), truncated: details.length > MAX_ERRORS };
  return error;
};

const parseCsvRows = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let quoteClosed = false;

  const currentRow = () => rows.length + 1;
  const pushField = () => {
    row.push(field);
    field = '';
    quoteClosed = false;
  };
  const pushRow = () => {
    pushField();
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  };
  const append = (character, rowNumber) => {
    if (field.length >= MAX_CELL_LENGTH) {
      throw new CsvSyntaxError(`Cell exceeds ${MAX_CELL_LENGTH} characters`, {
        row: rowNumber,
        code: 'CELL_TOO_LONG',
      });
    }
    field += character;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const rowNumber = currentRow();
    if (inQuotes) {
      const code = character.charCodeAt(0);
      if (code === 0 || code === 127 || (code < 32 && code !== 9 && code !== 10 && code !== 13)) {
        throw new CsvSyntaxError('Control characters are not allowed', {
          row: rowNumber,
          code: 'CONTROL_CHARACTER',
        });
      }
      if (character === '"') {
        if (text[index + 1] === '"') {
          append('"', rowNumber);
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        append(character, rowNumber);
      }
      continue;
    }

    if (quoteClosed) {
      if (character === ',') {
        pushField();
        continue;
      }
      if (character === '\r' || character === '\n') {
        if (character === '\r' && text[index + 1] === '\n') index += 1;
        pushRow();
        continue;
      }
      throw new CsvSyntaxError('Unexpected character after a closing quote', {
        row: rowNumber,
        code: 'INVALID_QUOTING',
      });
    }

    if (character === '"') {
      if (field.length) {
        throw new CsvSyntaxError('Unexpected quote inside an unquoted field', {
          row: rowNumber,
          code: 'INVALID_QUOTING',
        });
      }
      inQuotes = true;
      continue;
    }
    if (character === ',') {
      pushField();
      continue;
    }
    if (character === '\r' || character === '\n') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      pushRow();
      continue;
    }
    const code = character.charCodeAt(0);
    if (code === 0 || code === 127 || (code < 32 && code !== 9)) {
      throw new CsvSyntaxError('Control characters are not allowed', {
        row: rowNumber,
        code: 'CONTROL_CHARACTER',
      });
    }
    append(character, rowNumber);
  }

  if (inQuotes) {
    throw new CsvSyntaxError('Unterminated quoted field', {
      row: currentRow(),
      code: 'INVALID_QUOTING',
    });
  }
  if (field.length || row.length || quoteClosed) pushRow();
  return rows;
};

const parseTimestamp = (value) => {
  if (typeof value !== 'string' || !value) return null;
  // eslint-disable-next-line security/detect-unsafe-regex
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second, fraction = '', zone, offsetHour, offsetMinute] = match;
  const numericYear = Number(year);
  if (numericYear < 1970) return null;
  const milliseconds = Number(fraction.padEnd(3, '0'));
  const base = Date.UTC(
    numericYear,
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    milliseconds
  );
  const calendarCheck = new Date(base);
  if (
    calendarCheck.getUTCFullYear() !== numericYear ||
    calendarCheck.getUTCMonth() !== Number(month) - 1 ||
    calendarCheck.getUTCDate() !== Number(day) ||
    calendarCheck.getUTCHours() !== Number(hour) ||
    calendarCheck.getUTCMinutes() !== Number(minute) ||
    calendarCheck.getUTCSeconds() !== Number(second)
  ) {
    return null;
  }
  let offsetMs = 0;
  if (zone !== 'Z') {
    const hours = Number(offsetHour);
    const minutes = Number(offsetMinute);
    if (hours > 23 || minutes > 59) return null;
    offsetMs = (hours * 60 + minutes) * 60 * 1000 * (zone.startsWith('+') ? 1 : -1);
  }
  return new Date(base - offsetMs);
};

const parseMinor = (value, { allowZero = false } = {}) => {
  if (!/^(0|[1-9]\d*)$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || (!allowZero && parsed < 1)) return null;
  return parsed;
};

const decodeCsv = (buffer) => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch (error) {
    throw invalidCsv(
      [{ row: null, column: null, code: 'INVALID_ENCODING', message: 'File must be valid UTF-8' }],
      'Reconciliation CSV must be valid UTF-8'
    );
  }
};

const parseReconciliationCsv = ({ buffer, provider, periodStart, periodEnd }) => {
  if (!buffer || !buffer.length) {
    throw invalidCsv([{ row: null, column: null, code: 'EMPTY_FILE', message: 'CSV file is empty' }]);
  }
  const start = new Date(periodStart);
  const end = new Date(periodEnd);
  const csvText = decodeCsv(buffer);
  let rows;
  try {
    rows = parseCsvRows(csvText);
  } catch (error) {
    if (error instanceof CsvSyntaxError) throw invalidCsv(error.details, 'Reconciliation CSV syntax is invalid');
    throw error;
  }
  if (!rows.length) {
    throw invalidCsv([{ row: 1, column: null, code: 'CSV_EMPTY', message: 'CSV file has no header row' }]);
  }

  const header = rows[0];
  const headerErrors = [];
  const duplicateColumns = new Set();
  const seenColumns = new Set();
  header.forEach((column) => {
    if (seenColumns.has(column)) duplicateColumns.add(column);
    seenColumns.add(column);
  });
  duplicateColumns.forEach((column) => {
    headerErrors.push({
      row: 1,
      column,
      code: 'DUPLICATE_COLUMN',
      message: `Column ${column} appears more than once`,
    });
  });
  header.forEach((column) => {
    if (!COLUMNS.includes(column)) {
      headerErrors.push({ row: 1, column, code: 'UNKNOWN_COLUMN', message: `Unknown column ${column}` });
    }
  });
  REQUIRED_COLUMNS.forEach((column) => {
    if (!seenColumns.has(column)) {
      headerErrors.push({
        row: 1,
        column,
        code: 'REQUIRED_COLUMN_MISSING',
        message: `Required column ${column} is missing`,
      });
    }
  });
  if (headerErrors.length) throw invalidCsv(headerErrors);

  const dataRows = rows.slice(1);
  if (!dataRows.length) {
    throw invalidCsv([{ row: 2, column: null, code: 'NO_DATA_ROWS', message: 'CSV file has no data rows' }]);
  }
  if (dataRows.length > MAX_ROWS) {
    throw invalidCsv([
      {
        row: MAX_ROWS + 2,
        column: null,
        code: 'TOO_MANY_ROWS',
        message: `CSV file exceeds the maximum of ${MAX_ROWS} data rows`,
      },
    ]);
  }

  const errors = [];
  const entries = [];
  const seenKeys = new Set();

  dataRows.forEach((row, index) => {
    const rowNumber = index + 2;
    if (row.length !== header.length) {
      errors.push({
        row: rowNumber,
        column: null,
        code: 'WRONG_COLUMN_COUNT',
        message: `Expected ${header.length} columns but found ${row.length}`,
      });
      return;
    }
    const raw = {};
    header.forEach((column, columnIndex) => {
      raw[column] = row[columnIndex].trim();
    });
    const addError = (column, code, message) => {
      errors.push({ row: rowNumber, column, code, message });
    };
    const required = ['providerTransactionId', 'type', 'amountMinor', 'currency', 'status', 'occurredAt'];
    required.forEach((column) => {
      if (!raw[column]) addError(column, 'REQUIRED_VALUE', `${column} is required`);
    });

    if (raw.providerTransactionId && raw.providerTransactionId.length > 200) {
      addError('providerTransactionId', 'VALUE_TOO_LONG', 'providerTransactionId must be at most 200 characters');
    }
    if (raw.type && !TYPES.includes(raw.type)) {
      addError('type', 'INVALID_TYPE', 'type must be payment, refund, or payout');
    }
    const amountMinor = raw.amountMinor ? parseMinor(raw.amountMinor) : null;
    if (raw.amountMinor && amountMinor === null) {
      addError('amountMinor', 'INVALID_AMOUNT', 'amountMinor must be a positive integer without decimals or separators');
    }
    if (raw.currency && !CURRENCIES.includes(raw.currency)) {
      addError('currency', 'INVALID_CURRENCY', 'currency must be USD or ZiG');
    }
    if (raw.status && !STATUSES.includes(raw.status)) {
      addError('status', 'INVALID_STATUS', 'status must be settled, pending, reversed, or failed');
    }
    const occurredAt = raw.occurredAt ? parseTimestamp(raw.occurredAt) : null;
    if (raw.occurredAt && !occurredAt) {
      addError('occurredAt', 'INVALID_TIMESTAMP', 'occurredAt must be an ISO 8601 timestamp with an offset');
    }
    if (occurredAt && (occurredAt < start || occurredAt >= end)) {
      addError('occurredAt', 'OUTSIDE_PERIOD', 'occurredAt must be within the report period');
    }
    const feeMinor = raw.feeMinor ? parseMinor(raw.feeMinor, { allowZero: true }) : 0;
    if (raw.feeMinor && feeMinor === null) {
      addError('feeMinor', 'INVALID_FEE', 'feeMinor must be a non-negative integer without decimals or separators');
    }
    if (raw.reference && raw.reference.length > 200) {
      addError('reference', 'VALUE_TOO_LONG', 'reference must be at most 200 characters');
    }
    if (raw.type && raw.providerTransactionId) {
      const key = `${raw.type}:${raw.providerTransactionId}`;
      if (seenKeys.has(key)) {
        addError('providerTransactionId', 'DUPLICATE_ROW', 'Duplicate type and providerTransactionId in this file');
      }
      seenKeys.add(key);
    }
    if (errors.length > MAX_ERRORS) return;

    if (raw.providerTransactionId && raw.type && amountMinor !== null && raw.currency && raw.status && occurredAt) {
      entries.push({
        providerTransactionId: raw.providerTransactionId,
        type: raw.type,
        amountMinor,
        currency: raw.currency,
        status: raw.status,
        occurredAt: occurredAt.toISOString(),
        feeMinor: feeMinor === null ? 0 : feeMinor,
        reference: raw.reference || null,
      });
    }
  });

  if (errors.length) throw invalidCsv(errors, `Reconciliation CSV has ${errors.length} validation error(s)`);
  const fileSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    provider,
    periodStart: start,
    periodEnd: end,
    entries,
    fileSha256,
  };
};

module.exports = { parseReconciliationCsv, parseTimestamp, parseCsvRows };
