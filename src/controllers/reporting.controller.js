const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { reportingService } = require('../services');

const listReports = catchAsync(async (req, res) => {
  const reports = await reportingService.listReports({ actor: req.user });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', reports });
});

const runReport = catchAsync(async (req, res) => {
  const report = await reportingService.runReport({
    reportKey: req.params.reportKey,
    parameters: req.query,
    actor: req.user,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', report });
});

const ledgerSummary = catchAsync(async (req, res) => {
  const report = await reportingService.runReport({
    reportKey: 'ledger.summary',
    parameters: req.query,
    actor: req.user,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', report });
});

const listViews = catchAsync(async (req, res) => {
  const views = await reportingService.listViews({ actor: req.user, reportKey: req.query.reportKey });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', views });
});

const createView = catchAsync(async (req, res) => {
  const view = await reportingService.createView({
    actor: req.user,
    reportKey: req.body.reportKey,
    name: req.body.name,
    parameters: req.body.parameters,
    isDefault: req.body.isDefault,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', view });
});

const getView = catchAsync(async (req, res) => {
  const view = await reportingService.getView({ viewId: req.params.viewId, actor: req.user });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', view });
});

const updateView = catchAsync(async (req, res) => {
  const view = await reportingService.updateView({
    viewId: req.params.viewId,
    actor: req.user,
    updates: req.body,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', view });
});

const deleteView = catchAsync(async (req, res) => {
  await reportingService.deleteView({ viewId: req.params.viewId, actor: req.user, requestId: req.id });
  res.status(httpStatus.NO_CONTENT).send();
});

const runView = catchAsync(async (req, res) => {
  const result = await reportingService.runView({ viewId: req.params.viewId, actor: req.user });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', report: result.report, view: result.view });
});

module.exports = {
  listReports,
  runReport,
  ledgerSummary,
  listViews,
  createView,
  getView,
  updateView,
  deleteView,
  runView,
};
