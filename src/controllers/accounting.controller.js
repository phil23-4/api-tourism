const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { exportService, financialIntegrityService } = require('../services');

const assertAccountingKind = (kind) => {
  if (!String(kind || '').startsWith('accounting.')) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Only accounting.* export kinds can be used here',
      true,
      '',
      'ACCOUNTING_EXPORT_KIND_INVALID'
    );
  }
};

const exporters = catchAsync(async (req, res) => {
  const available = (await exportService.listExportCatalogue({ actor: req.user })).filter((exporter) =>
    exporter.kind.startsWith('accounting.')
  );
  res.status(httpStatus.OK).json({ status: 'success', exporters: available });
});

const create = catchAsync(async (req, res) => {
  assertAccountingKind(req.body.kind);
  const job = await exportService.createExport({
    kind: req.body.kind,
    format: req.body.format,
    filters: req.body.filters,
    actor: req.user,
    requestId: req.id,
    idempotencyKey: req.get('Idempotency-Key'),
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', exportJob: job });
});

const list = catchAsync(async (req, res) => {
  if (req.query.kind) assertAccountingKind(req.query.kind);
  const exports = await exportService.listExports({
    actor: req.user,
    status: req.query.status,
    kind: req.query.kind,
    kindPrefix: 'accounting.',
    requestedBy: req.query.requestedBy,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', exports });
});

const get = catchAsync(async (req, res) => {
  const exportJob = await exportService.getExport(req.params.exportId, req.user);
  if (!exportJob.kind.startsWith('accounting.')) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Accounting export not found', true, '', 'ACCOUNTING_EXPORT_NOT_FOUND');
  }
  res.status(httpStatus.OK).json({ status: 'success', exportJob });
});

const download = catchAsync(async (req, res, next) => {
  const exportJob = await exportService.getExport(req.params.exportId, req.user, 'export');
  if (!exportJob.kind.startsWith('accounting.')) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Accounting export not found', true, '', 'ACCOUNTING_EXPORT_NOT_FOUND');
  }
  const { stream, contentType, fileName } = await exportService.getExportDownload({
    exportId: req.params.exportId,
    actor: req.user,
  });
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${String(fileName).replace(/"/g, '')}"`);
  stream.on('error', next);
  stream.pipe(res);
});

const integrity = catchAsync(async (req, res) => {
  const report = await financialIntegrityService.runFinancialIntegrityReport({
    currency: req.query.currency || null,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', report });
});

module.exports = { exporters, create, list, get, download, integrity };
