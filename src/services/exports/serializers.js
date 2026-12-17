const DANGEROUS_CELL_PREFIX = /^[=+\-@\t\r]/;

const csvCell = (value) => {
  if (value === null || value === undefined) return '';
  let text;
  if (value instanceof Date) text = value.toISOString();
  else if (typeof value === 'object') text = JSON.stringify(value);
  else text = String(value);
  // Spreadsheet software may evaluate a cell beginning with these characters.
  if (typeof value === 'string' && DANGEROUS_CELL_PREFIX.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const csvHeader = (columns) => columns.map((column) => csvCell(column.label)).join(',');

const csvRow = (columns, record) => columns.map((column) => csvCell(record[column.key])).join(',');

const jsonlRow = (record) => JSON.stringify(record);

const contentTypeFor = (format) => (format === 'jsonl' ? 'application/x-ndjson; charset=utf-8' : 'text/csv; charset=utf-8');

module.exports = { csvCell, csvHeader, csvRow, jsonlRow, contentTypeFor };
