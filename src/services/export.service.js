/* eslint-disable no-await-in-loop */
const crypto = require('crypto');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const config = require('../config/config');
const { ExportJob } = require('../models');
const ApiError = require('../utils/ApiError');
const logger = require('../config/logger');
const { hashIdempotencyKey } = require('../utils/idempotencyKey');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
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

const createExport = async ({ kind, format = 'csv', filters = {}, actor, requestId = null, idempotencyKey = null }) => {
  const requestedBy = actor._id || actor.id;
  const scopedIdempotencyKey = hashIdempotencyKey(idempotencyKey);
  if (scopedIdempotencyKey) {
    const prior = await ExportJob.findOne({ requestedBy, idempotencyKey: scopedIdempotencyKey });
    if (prior) return prior;
  }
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
  let job;
  try {
    job = await ExportJob.create({
      kind,
      format,
      filters: safeFilters,
      requestedBy,
      requestId,
      idempotencyKey: scopedIdempotencyKey,
    });
  } catch (error) {
    if (scopedIdempotencyKey && error.code === 11000) {
      const prior = await ExportJob.findOne({ requestedBy, idempotencyKey: scopedIdempotencyKey });
      if (prior) return prior;
    }
    throw error;
  }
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
      .sort({ createdAt: -1, _id: -1 })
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

const leaseMs = () => config.exports.leaseSeconds * 1000;

const claimableProcessingFilter = (now) => ({
  status: 'processing',
  $or: [
    { leaseExpiresAt: { $lte: now } },
    { leaseExpiresAt: null, startedAt: { $lte: new Date(now.getTime() - leaseMs()) } },
  ],
});

const renewLease = async (jobId, leaseOwner) => {
  const now = new Date();
  return ExportJob.findOneAndUpdate(
    { _id: jobId, status: 'processing', leaseOwner },
    { $set: { leaseExpiresAt: new Date(now.getTime() + leaseMs()) } },
    { returnDocument: 'after' }
  );
};

const exportLeaseLost = () =>
  new ApiError(httpStatus.CONFLICT, 'The export job lease was lost before completion', true, '', 'EXPORT_LEASE_LOST');

const isMissingGridFile = (error) =>
  error &&
  (error.code === 'FileNotFound' || error.code === 26 || /FileNotFound|File not found/i.test(String(error.message || '')));

const deleteExportFile = async (fileId, { allowMissing = false } = {}) => {
  try {
    await bucket().delete(fileId);
    return true;
  } catch (error) {
    if (allowMissing && isMissingGridFile(error)) return false;
    throw error;
  }
};

const processExport = async (job) => {
  const exporter = requireExporter(job.kind);
  const filters = validateFilters(exporter, job.filters || {}) || {};
  const fileName = `${job.kind}-${job._id}-${Date.now()}.${job.format}`;
  const contentType = contentTypeFor(job.format);
  const exportBucket = bucket();
  const { leaseOwner } = job;
  let leaseLost = false;
  let leaseTimer;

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
    const heartbeatMs = Math.max(1000, Math.min(Math.floor(leaseMs() / 3), 30 * 1000));
    leaseTimer = setInterval(() => {
      renewLease(job._id, leaseOwner)
        .then((renewed) => {
          if (!renewed) leaseLost = true;
        })
        .catch((error) => {
          leaseLost = true;
          logger.warn(`Unable to renew export lease ${job._id}: ${error.message}`);
        });
    }, heartbeatMs);
    if (leaseTimer.unref) leaseTimer.unref();

    // Persist the GridFS file reference as soon as upload starts. A crash before
    // completion then leaves a recoverable reference rather than an orphan.
    const recordedFile = await ExportJob.updateOne(
      { _id: job._id, status: 'processing', leaseOwner },
      { $set: { fileId: upload.id, fileName, contentType } }
    );
    if (!recordedFile.matchedCount) throw exportLeaseLost();

    if (job.format === 'csv') await write(`${csvHeader(exporter.columns)}\n`);
    // eslint-disable-next-line no-restricted-syntax
    for await (const record of exporter.iterate(filters, { requestedBy: job.requestedBy })) {
      if (leaseLost) throw exportLeaseLost();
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

    const expiresAt = new Date(Date.now() + config.exports.retentionDays * 24 * 60 * 60 * 1000);
    const completed = await ExportJob.updateOne(
      { _id: job._id, status: 'processing', leaseOwner },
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
          leaseOwner: null,
          leaseExpiresAt: null,
        },
      }
    );
    if (!completed.matchedCount) throw exportLeaseLost();
    await auditService.recordAuditSafe({
      action: 'export.completed',
      resourceType: 'export_job',
      resourceId: job._id,
      metadata: { kind: job.kind, format: job.format, rowCount, fileSize, expiresAt },
    });
    return rowCount;
  } catch (error) {
    // destroy() alone does not settle the `finished` promise on this stream.
    // Abort removes any partially written chunks, then delete any files document
    // that was already finalized (for example when only the completion update
    // failed). A missing file after abort is already clean.
    if (upload.state && !upload.state.streamEnd && !upload.state.aborted) {
      await upload.abort().catch(() => {});
    }
    upload.destroy();
    finished.catch(() => {});
    try {
      await deleteExportFile(upload.id, { allowMissing: true });
    } catch (cleanupError) {
      // Keep the error visible and let the caller persist the surviving fileId.
      error.exportFileCleanupFailed = true;
      error.exportFileId = upload.id;
      error.exportFileCleanupError = cleanupError.message;
    }
    throw error;
  } finally {
    if (leaseTimer) clearInterval(leaseTimer);
  }
};

const failLeasedJob = async (job, leaseOwner, error) => {
  const message = String((error && error.message) || error || 'Unknown error');
  const cleanupSuffix = error.exportFileCleanupFailed
    ? `; file cleanup failed: ${String(error.exportFileCleanupError || 'unknown error')}`
    : '';
  const now = new Date();
  const update = {
    status: 'failed',
    error: `${message}${cleanupSuffix}`.slice(0, 500),
    finishedAt: now,
    leaseOwner: null,
    leaseExpiresAt: null,
    expiresAt: new Date(now.getTime() + config.exports.retentionDays * 24 * 60 * 60 * 1000),
  };
  if (error.exportFileCleanupFailed) update.fileId = error.exportFileId;
  else update.fileId = null;
  await ExportJob.updateOne({ _id: job._id, status: 'processing', leaseOwner }, { $set: update });
};

const processQueued = async (limit = 10) => {
  const result = { started: 0, completed: 0, failed: 0, leased: 0, reclaimed: 0, leaseLost: 0 };
  for (let index = 0; index < limit; index += 1) {
    assertLeaseWritable();
    const now = new Date();
    const leaseOwner = crypto.randomUUID();
    const job = await ExportJob.findOneAndUpdate(
      { $or: [{ status: 'queued' }, claimableProcessingFilter(now)] },
      {
        $set: {
          status: 'processing',
          startedAt: now,
          finishedAt: null,
          error: null,
          leaseOwner,
          leaseExpiresAt: new Date(now.getTime() + leaseMs()),
        },
        $inc: { attempts: 1 },
      },
      { sort: { createdAt: 1, _id: 1 }, returnDocument: 'after' }
    );
    if (!job) break;
    result.started += 1;
    result.leased += 1;
    if (job.attempts > 1) result.reclaimed += 1;

    try {
      if (job.fileId) {
        // A reclaimed job may have an earlier attempt's file. Delete it before
        // starting a new upload; if deletion fails the reference stays on the
        // failed job so operators can see and retry the cleanup.
        await deleteExportFile(job.fileId, { allowMissing: true });
        const cleared = await ExportJob.updateOne(
          { _id: job._id, status: 'processing', leaseOwner },
          { $set: { fileId: null } }
        );
        if (!cleared.matchedCount) throw exportLeaseLost();
      }
      await processExport(job);
      result.completed += 1;
    } catch (error) {
      const message = String((error && error.message) || error || 'Unknown error');
      if (error.errorCode === 'EXPORT_LEASE_LOST') {
        result.leaseLost += 1;
        logger.warn(`Export lease lost for job ${job._id}: ${message}`);
      } else {
        await failLeasedJob(job, leaseOwner, error).catch(() => {});
        result.failed += 1;
        await auditService.recordAuditSafe({
          action: 'export.failed',
          resourceType: 'export_job',
          resourceId: job._id,
          metadata: { kind: job.kind, error: message },
        });
      }
    }
  }
  return result;
};

const cleanupExpired = async ({ now = new Date(), limit = 100 } = {}) => {
  const due = await ExportJob.find({
    $or: [
      { status: 'completed', expiresAt: { $lte: now } },
      { status: 'failed', fileId: { $ne: null }, expiresAt: { $lte: now } },
    ],
  })
    .sort({ expiresAt: 1, _id: 1 })
    .limit(limit)
    .select('_id fileId');
  let count = 0;
  const failures = [];
  await due.reduce(async (promise, job) => {
    await promise;
    assertLeaseWritable();
    try {
      if (job.fileId) await deleteExportFile(job.fileId, { allowMissing: true });
      const updated = await ExportJob.findOneAndUpdate(
        { _id: job._id, status: { $in: ['completed', 'failed'] } },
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
    } catch (error) {
      failures.push({ jobId: String(job._id), error: error.message });
      logger.warn(`Unable to delete expired export file for job ${job._id}: ${error.message}`);
    }
  }, Promise.resolve());

  if (failures.length) {
    const error = new Error(`Unable to delete ${failures.length} expired export file(s)`);
    error.failures = failures;
    throw error;
  }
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
