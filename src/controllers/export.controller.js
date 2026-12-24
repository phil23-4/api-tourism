const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { exportService } = require('../services');

const create = catchAsync(async (req, res) => {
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

const listExporters = catchAsync(async (req, res) => {
  const exporters = await exportService.listExportCatalogue({ actor: req.user });
  res.status(httpStatus.OK).json({ status: 'success', exporters });
});

const list = catchAsync(async (req, res) => {
  const exports = await exportService.listExports({
    actor: req.user,
    status: req.query.status,
    kind: req.query.kind,
    requestedBy: req.query.requestedBy,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', exports });
});

const get = catchAsync(async (req, res) => {
  const exportJob = await exportService.getExport(req.params.exportId, req.user);
  res.status(httpStatus.OK).json({ status: 'success', exportJob });
});

const download = catchAsync(async (req, res, next) => {
  const { stream, contentType, fileName } = await exportService.getExportDownload({
    exportId: req.params.exportId,
    actor: req.user,
  });
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${String(fileName).replace(/"/g, '')}"`);
  stream.on('error', next);
  stream.pipe(res);
});

module.exports = { create, listExporters, list, get, download };
