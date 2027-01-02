const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { legalDocumentService, policyAcceptanceService } = require('../services');

const listPublic = catchAsync(async (req, res) => {
  const documents = await legalDocumentService.listPublicDocuments();
  res.status(httpStatus.OK).json({ status: 'success', documents });
});

const getPublic = catchAsync(async (req, res) => {
  const document = await legalDocumentService.getPublicDocument(req.params.kind);
  res.status(httpStatus.OK).json({ status: 'success', document });
});

const recordAcceptance = catchAsync(async (req, res) => {
  const result = await policyAcceptanceService.recordAcceptance({
    kind: req.body.kind,
    version: req.body.version,
    checksum: req.body.checksum || null,
    context: req.body.context,
    source: req.body.source || 'api',
    actor: req.user,
    operatorId: req.body.operatorId || null,
    requestId: req.id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(result.created ? httpStatus.CREATED : httpStatus.OK).json({
    status: 'success',
    acceptance: policyAcceptanceService.toAcceptanceView(result.acceptance),
  });
});

module.exports = { listPublic, getPublic, recordAcceptance };
