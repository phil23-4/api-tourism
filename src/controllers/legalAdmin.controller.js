const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { legalDocumentService, platformSettingsService } = require('../services');

const listDocuments = catchAsync(async (req, res) => {
  const documents = await legalDocumentService.listAdminDocuments({
    kind: req.query.kind,
    version: req.query.version,
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', documents });
});

const getDocument = catchAsync(async (req, res) => {
  const document = await legalDocumentService.getAdminDocument(req.params.documentId);
  res.status(httpStatus.OK).json({ status: 'success', document });
});

const createDocument = catchAsync(async (req, res) => {
  const document = await legalDocumentService.createDraft({
    kind: req.body.kind,
    version: req.body.version,
    effectiveAt: req.body.effectiveAt,
    bodyMarkdown: req.body.bodyMarkdown,
    data: req.body.data,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', document });
});

const updateDocument = catchAsync(async (req, res) => {
  const document = await legalDocumentService.updateDraft({
    documentId: req.params.documentId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', document });
});

const publishDocument = catchAsync(async (req, res) => {
  const document = await legalDocumentService.publishDocument({
    documentId: req.params.documentId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', document });
});

const retireDocument = catchAsync(async (req, res) => {
  const document = await legalDocumentService.retireDocument({
    documentId: req.params.documentId,
    actor: req.user,
    requestId: req.id,
    reason: req.body && req.body.reason ? req.body.reason : null,
  });
  res.status(httpStatus.OK).json({ status: 'success', document });
});

const getSettings = catchAsync(async (req, res) => {
  const settings = await platformSettingsService.getSettings();
  res.status(httpStatus.OK).json({ status: 'success', settings });
});

const updateSettings = catchAsync(async (req, res) => {
  const settings = await platformSettingsService.upsertSettings({
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', settings });
});

module.exports = {
  listDocuments,
  getDocument,
  createDocument,
  updateDocument,
  publishDocument,
  retireDocument,
  getSettings,
  updateSettings,
};
