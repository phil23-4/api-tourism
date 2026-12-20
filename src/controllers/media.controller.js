const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { mediaService } = require('../services');

const list = catchAsync(async (req, res) => {
  const assets = await mediaService.listAssets({
    folder: req.query.folder,
    tag: req.query.tag,
    status: req.query.status,
    search: req.query.search,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', assets });
});

const get = catchAsync(async (req, res) => {
  const asset = await mediaService.getAsset(req.params.assetId);
  res.status(httpStatus.OK).json({ status: 'success', asset });
});

const upload = catchAsync(async (req, res) => {
  const asset = await mediaService.uploadAsset({
    file: req.file,
    actor: req.user,
    altText: req.body.altText || null,
    tags: req.body.tags || [],
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', asset });
});

const update = catchAsync(async (req, res) => {
  const asset = await mediaService.updateAsset({
    assetId: req.params.assetId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', asset });
});

const attach = catchAsync(async (req, res) => {
  const result = await mediaService.attachAsset({
    assetId: req.params.assetId,
    resourceType: req.body.resourceType,
    resourceId: req.body.resourceId,
    field: req.body.field,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

const detach = catchAsync(async (req, res) => {
  const asset = await mediaService.detachAsset({
    assetId: req.params.assetId,
    referenceId: req.params.referenceId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', asset });
});

const remove = catchAsync(async (req, res) => {
  const asset = await mediaService.deleteAsset({
    assetId: req.params.assetId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', asset });
});

const cleanup = catchAsync(async (req, res) => {
  const result = await mediaService.cleanupOrphans({
    dryRun: req.body.dryRun !== false,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', cleanup: result });
});

module.exports = { list, get, upload, update, attach, detach, remove, cleanup };
