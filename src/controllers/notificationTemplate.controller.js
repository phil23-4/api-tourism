const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { notificationTemplateService } = require('../services');

const list = catchAsync(async (req, res) => {
  const templates = await notificationTemplateService.listTemplates({
    key: req.query.key,
    channel: req.query.channel,
    locale: req.query.locale,
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', templates });
});

const get = catchAsync(async (req, res) => {
  const template = await notificationTemplateService.getTemplate(req.params.templateId);
  res.status(httpStatus.OK).json({ status: 'success', template });
});

const create = catchAsync(async (req, res) => {
  const template = await notificationTemplateService.createDraft({
    ...req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', template });
});

const update = catchAsync(async (req, res) => {
  const template = await notificationTemplateService.updateDraft({
    templateId: req.params.templateId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', template });
});

const publish = catchAsync(async (req, res) => {
  const template = await notificationTemplateService.publishTemplate({
    templateId: req.params.templateId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', template });
});

const archive = catchAsync(async (req, res) => {
  const template = await notificationTemplateService.archiveTemplate({
    templateId: req.params.templateId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', template });
});

const preview = catchAsync(async (req, res) => {
  const rendered = await notificationTemplateService.previewTemplate({
    templateId: req.params.templateId,
    payload: req.body.payload || {},
  });
  res.status(httpStatus.OK).json({ status: 'success', preview: rendered });
});

module.exports = { list, get, create, update, publish, archive, preview };
