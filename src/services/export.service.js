/* eslint-disable no-await-in-loop */
const crypto = require('crypto');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const config = require('../config/config');
const { ExportJob } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');
const roleService = require('./role.service');
const { requireExporter, getExporter, listExporters } = require('./exports/registry');
const { csvHeader, csvRow, jsonlRow, contentTypeFor } = require('./exports/serializers');
// Register the built-in exporters. Feature modules add their exporters the same way.
require('./exports/audit.exporter');
require('./exports/accounting.exporter');
require('./exports/operational.exporter');

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'exports' });

const assertCanUseExporter = async (actor, exporter) => {
  if (!exporter.permission) return;
  const allowed = await roleService.userHasPermissions(actor, [exporter.permission]);
  if (!allowed) throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
};

const assertCanReadExporter = async (actor, exporter) => {
  const permission = exporter.readPermission || exporter.permission;
  if (!permission) return;
  const allowed = await roleService.userHasPermissions(actor, [permission]);
  if (!allowed) throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
};

const listExportCatalogue = async ({ actor }) => {
  const granted = await roleService.getUserPermissions(actor);
  return listExporters().filter((exporter) => granted.has(exporter.readPermission || exporter.permission));
};

const validateFilters = (exporter, filters) => {
  if (!exporter.filtersSchema) return filters;
  const { error, value } = exporter.filtersSchema.validate(filters, {
    abortEarly: false,
    stripUnknown: true,
    convert: true,
  });
  if (error) {
    throw new ApiError(httpStatus.BAD_REQUEST, `filters: ${error.details[0].message}`, true, '', 'INVALID_EXPORT_FILTERS');
  }
  return value;
};

const createExport = async ({ kind, format = 'csv', filters = {}, actor, requestId = null }) => {
  const exporter = requireExporter(kind);
  await assertCanUseExporter(actor, exporter);
  if (!exporter.formats.includes(format)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Export kind ${kind} does not support format ${format}`,
      true,
      '',
      'UNSUPPORTED_EXPORT_FORMAT'
    );
  }
  const safeFilters = validateFilters(exporter, filters) || {};
  const job = await ExportJob.create({
    kind,
    format,
    filters: safeFilters,
    requestedBy: actor._id || actor.id,
    requestId,
  });
  await auditService.recordAuditSafe({
    action: 'export.created',
    resourceType: 'export_job',
    resourceId: job._id,
    actor,
    requestId,
    metadata: { kind, format },
  });
  return job;
};

const getExport = async (exportId, actor, access = 'read') => {
  const job = await ExportJob.findById(exportId).populate('requestedBy', 'username email role');
  if (!job) throw new ApiError(httpStatus.NOT_FOUND, 'Export job not found', true, '', 'EXPORT_NOT_FOUND');
  const exporter = getExporter(job.kind);
  if (!exporter) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
  }
  if (access === 'export') await assertCanUseExporter(actor, exporter);
  else await assertCanReadExporter(actor, exporter);
  return job;
};

const listExports = async ({ actor, status, kind, kindPrefix, requestedBy, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  const granted = await roleService.getUserPermissions(actor);
  const accessibleKinds = listExporters()
    .filter((exporter) => granted.has(exporter.readPermission || exporter.permission))
    .map((exporter) => exporter.kind);
  if (kind) {
    if (getExporter(kind) && !accessibleKinds.includes(kind)) {
      throw new ApiError(httpStatus.FORBIDDEN, 'Forbidden', true, '', 'PERMISSION_DENIED');
    }
    filter.kind = kind;
  } else {
    const kinds = kindPrefix ? accessibleKinds.filter((entry) => entry.startsWith(kindPrefix)) : accessibleKinds;
    filter.kind = { $in: kinds };
  }
  if (requestedBy) filter.requestedBy = requestedBy;
  const [results, totalResults] = await Promise.all([
    ExportJob.find(filter)
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('requestedBy', 'username email role'),
    ExportJob.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const writeChunk = (stream, chunk) =>
  new Promise((resolve, reject) => {
    if (stream.write(chunk)) return resolve();
    const onError = (error) => reject(error);
    stream.once('error', onError);
    stream.once('drain', () => {
      stream.removeListener('error', onError);
      resolve();
    });
  });

const processExport = async (job) => {
  const exporter = requireExporter(job.kind);
  const filters = validateFilters(exporter, job.filters || {}) || {};
  const fileName = `${job.kind}-${job._id}-${Date.now()}.${job.format}`;
  const contentType = contentTypeFor(job.format);
  const exportBucket = bucket();
  const upload = exportBucket.openUploadStream(fileName, {
    metadata: { exportJob: String(job._id), requestedBy: String(job.requestedBy), kind: job.kind },
  });
  const finished = new Promise((resolve, reject) => {
    upload.once('finish', resolve);
    upload.once('error', reject);
  });
  const hash = crypto.createHash('sha256');
  let rowCount = 0;
  let fileSize = 0;

  const write = async (text) => {
    const buffer = Buffer.from(text, 'utf8');
    hash.update(buffer);
    fileSize += buffer.length;
    await writeChunk(upload, buffer);
  };

  try {
    if (job.format === 'csv') await write(`${csvHeader(exporter.columns)}\n`);
    // eslint-disable-next-line no-restricted-syntax
    for await (const record of exporter.iterate(filters, { requestedBy: job.requestedBy })) {
      rowCount += 1;
      if (rowCount > exporter.maxRows) {
        throw new ApiError(
          httpStatus.REQUEST_ENTITY_TOO_LARGE,
          `Export exceeds the maximum of ${exporter.maxRows} rows`,
          true,
          '',
          'EXPORT_ROW_LIMIT'
        );
      }
      const line = job.format === 'csv' ? csvRow(exporter.columns, record) : jsonlRow(record);
      await write(`${line}\n`);
    }
    upload.end();
    await finished;
  } catch (error) {
    upload.destroy();
    await finished.catch(() => {});
    await exportBucket.delete(upload.id).catch(() => {});
    throw error;
  }

  const expiresAt = new Date(Date.now() + config.exports.retentionDays * 24 * 60 * 60 * 1000);
  await ExportJob.updateOne(
    { _id: job._id, status: 'processing' },
    {
      $set: {
        status: 'completed',
        rowCount,
        fileName,
        contentType,
        fileId: upload.id,
        fileSize,
        checksum: hash.digest('hex'),
        finishedAt: new Date(),
        expiresAt,
        error: null,
      },
    }
  );
  await auditService.recordAuditSafe({
    action: 'export.completed',
    resourceType: 'export_job',
    resourceId: job._id,
    metadata: { kind: job.kind, format: job.format, rowCount, fileSize, expiresAt },
  });
  return rowCount;
};

const processQueued = async (limit = 10) => {
  const result = { started: 0, completed: 0, failed: 0 };
  for (let index = 0; index < limit; index += 1) {
    const job = await ExportJob.findOneAndUpdate(
      { status: 'queued' },
      { $set: { status: 'processing', startedAt: new Date(), finishedAt: null, error: null } },
      { sort: { createdAt: 1 }, returnDocument: 'after' }
    );
    if (!job) break;
    result.started += 1;
    try {
      await processExport(job);
      result.completed += 1;
    } catch (error) {
      const message = String((error && error.message) || error || 'Unknown error').slice(0, 500);
      await ExportJob.updateOne(
        { _id: job._id, status: 'processing' },
        { $set: { status: 'failed', error: message, finishedAt: new Date() } }
      );
      result.failed += 1;
      await auditService.recordAuditSafe({
        action: 'export.failed',
        resourceType: 'export_job',
        resourceId: job._id,
        metadata: { kind: job.kind, error: message },
      });
    }
  }
  return result;
};

const cleanupExpired = async ({ now = new Date(), limit = 100 } = {}) => {
  const due = await ExportJob.find({ status: 'completed', expiresAt: { $lte: now } })
    .sort({ expiresAt: 1 })
    .limit(limit)
    .select('_id fileId');
  let count = 0;
  await due.reduce(async (promise, job) => {
    await promise;
    if (job.fileId)
      await bucket()
        .delete(job.fileId)
        .catch(() => {});
    const updated = await ExportJob.findOneAndUpdate(
      { _id: job._id, status: 'completed' },
      { $set: { status: 'expired', expiredAt: now, fileId: null } },
      { returnDocument: 'after' }
    );
    if (updated) {
      count += 1;
      await auditService.recordAuditSafe({
        action: 'export.expired',
        resourceType: 'export_job',
        resourceId: updated._id,
        metadata: { kind: updated.kind },
      });
    }
  }, Promise.resolve());
  return count;
};

const getExportDownload = async ({ exportId, actor }) => {
  const job = await getExport(exportId, actor, 'export');
  if (job.status === 'expired') {
    throw new ApiError(httpStatus.GONE, 'Export file has expired', true, '', 'EXPORT_EXPIRED');
  }
  if (job.status !== 'completed' || !job.fileId) {
    throw new ApiError(httpStatus.CONFLICT, 'Export file is not available', true, '', 'EXPORT_NOT_READY');
  }
  if (job.expiresAt && job.expiresAt <= new Date()) {
    await cleanupExpired({ now: new Date(), limit: 100 });
    throw new ApiError(httpStatus.GONE, 'Export file has expired', true, '', 'EXPORT_EXPIRED');
  }
  const files = await bucket().find({ _id: job.fileId }).limit(1).toArray();
  if (!files.length) {
    await ExportJob.updateOne(
      { _id: job._id, status: 'completed' },
      { $set: { status: 'expired', expiredAt: new Date(), fileId: null } }
    );
    throw new ApiError(httpStatus.GONE, 'Export file is no longer available', true, '', 'EXPORT_FILE_MISSING');
  }
  await auditService.recordAuditSafe({
    action: 'export.downloaded',
    resourceType: 'export_job',
    resourceId: job._id,
    actor,
    metadata: { kind: job.kind, rowCount: job.rowCount },
  });
  return {
    job,
    stream: bucket().openDownloadStream(job.fileId),
    contentType: job.contentType || contentTypeFor(job.format),
    fileName: job.fileName,
  };
};

module.exports = {
  createExport,
  listExportCatalogue,
  getExport,
  listExports,
  processQueued,
  cleanupExpired,
  getExportDownload,
};
