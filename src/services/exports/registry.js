const httpStatus = require('http-status');
const config = require('../../config/config');
const ApiError = require('../../utils/ApiError');

const exporters = new Map();

const invalid = (message) => new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'EXPORT_KIND_INVALID');

const registerExporter = (definition) => {
  if (!definition || typeof definition !== 'object') throw invalid('Exporter definition is required');
  const {
    kind,
    permission,
    readPermission = permission,
    iterate,
    columns,
    filtersSchema = null,
    formats = ['csv', 'jsonl'],
    maxRows = config.exports.maxRows,
    description = null,
    schemaVersion = 1,
  } = definition;
  if (!kind || typeof kind !== 'string') throw invalid('Exporter kind is required');
  if (!permission || typeof permission !== 'string') throw invalid('Exporter permission is required');
  if (!readPermission || typeof readPermission !== 'string') throw invalid('Exporter readPermission is required');
  if (typeof iterate !== 'function') throw invalid('Exporter iterate must be an async iterable function');
  if (!Array.isArray(columns) || !columns.length) throw invalid('Exporter columns are required');
  if (!Array.isArray(formats) || !formats.length) throw invalid('Exporter formats are required');
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw invalid('Exporter schemaVersion must be a positive integer');
  }
  if (!Number.isInteger(maxRows) || maxRows < 1) throw invalid('Exporter maxRows must be a positive integer');
  const normalizedColumns = columns.map((column) => {
    if (typeof column === 'string') return { key: column, label: column };
    if (!column || typeof column.key !== 'string') throw invalid('Each exporter column requires a key');
    return { key: column.key, label: column.label || column.key };
  });
  const normalized = Object.freeze({
    kind,
    permission,
    readPermission,
    iterate,
    columns: normalizedColumns,
    filtersSchema,
    formats,
    maxRows,
    description,
    schemaVersion,
  });
  exporters.set(kind, normalized);
  return normalized;
};

const unregisterExporter = (kind) => exporters.delete(kind);

const getExporter = (kind) => exporters.get(kind) || null;

const requireExporter = (kind) => {
  const exporter = getExporter(kind);
  if (!exporter) {
    throw new ApiError(httpStatus.BAD_REQUEST, `Unknown export kind: ${kind}`, true, '', 'UNKNOWN_EXPORT_KIND');
  }
  return exporter;
};

const listExporters = () =>
  [...exporters.values()].map(({ kind, permission, readPermission, formats, description, schemaVersion }) => ({
    kind,
    permission,
    readPermission,
    formats,
    description,
    schemaVersion,
  }));

const clearExportersForTests = () => exporters.clear();

module.exports = {
  registerExporter,
  unregisterExporter,
  getExporter,
  requireExporter,
  listExporters,
  clearExportersForTests,
};
