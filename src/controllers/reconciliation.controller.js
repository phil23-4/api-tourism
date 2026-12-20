const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { reconciliationService } = require('../services');

const importReport = catchAsync(async (req, res) => {
  const report = await reconciliationService.importReport({
    payload: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', report });
});

const importCsvReport = catchAsync(async (req, res) => {
  const report = await reconciliationService.importCsvReport({
    file: req.file,
    provider: req.body.provider,
    periodStart: req.body.periodStart,
    periodEnd: req.body.periodEnd,
    source: req.body.source,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', report });
});

const listReports = catchAsync(async (req, res) => {
  const reports = await reconciliationService.listReports({
    provider: req.query.provider,
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', reports });
});

const getReport = catchAsync(async (req, res) => {
  const report = await reconciliationService.getReport(req.params.reportId);
  res.status(httpStatus.OK).json({ status: 'success', report });
});

const run = catchAsync(async (req, res) => {
  const reconciliationRun = await reconciliationService.runReconciliation({
    reportId: req.body.reportId,
    includeUnreportedLocal: req.body.includeUnreportedLocal,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', run: reconciliationRun });
});

const listRuns = catchAsync(async (req, res) => {
  const runs = await reconciliationService.listRuns({
    status: req.query.status,
    provider: req.query.provider,
    report: req.query.report,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', runs });
});

const getRun = catchAsync(async (req, res) => {
  const reconciliationRun = await reconciliationService.getRun(req.params.runId);
  res.status(httpStatus.OK).json({ status: 'success', run: reconciliationRun });
});

const listExceptions = catchAsync(async (req, res) => {
  const exceptions = await reconciliationService.listExceptions({
    status: req.query.status,
    code: req.query.code,
    run: req.query.run,
    provider: req.query.provider,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', exceptions });
});

const getException = catchAsync(async (req, res) => {
  const exception = await reconciliationService.getException(req.params.exceptionId);
  res.status(httpStatus.OK).json({ status: 'success', exception });
});

const resolveException = catchAsync(async (req, res) => {
  const exception = await reconciliationService.resolveException({
    exceptionId: req.params.exceptionId,
    resolution: req.body.resolution,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', exception });
});

module.exports = {
  importReport,
  importCsvReport,
  listReports,
  getReport,
  run,
  listRuns,
  getRun,
  listExceptions,
  getException,
  resolveException,
};
