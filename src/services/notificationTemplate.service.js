const httpStatus = require('http-status');
const crypto = require('crypto');
const validator = require('validator');
const { NotificationTemplate } = require('../models');
const ApiError = require('../utils/ApiError');
const { hashIdempotencyKey } = require('../utils/idempotencyKey');
const { interpolate } = require('./notifications/interpolation');
const { emailHtml } = require('./notifications/templateResolver');
const auditService = require('./audit.service');
const notificationService = require('./notification.service');

const invalidTemplate = (message, code = 'NOTIFICATION_TEMPLATE_INVALID') =>
  new ApiError(httpStatus.BAD_REQUEST, message, true, '', code);

const auditTemplate = ({ action, template, actor, requestId, metadata = {} }) =>
  auditService.recordAuditSafe({
    action,
    resourceType: 'notification_template',
    resourceId: template._id,
    actor,
    requestId,
    metadata: {
      key: template.key,
      channel: template.channel,
      locale: template.locale,
      version: template.version,
      ...metadata,
    },
  });

const listTemplates = async ({ key, channel, locale, status, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (key) filter.key = key;
  if (channel) filter.channel = channel;
  if (locale) filter.locale = locale;
  if (status) filter.status = status;
  const [results, totalResults] = await Promise.all([
    NotificationTemplate.find(filter)
      .sort({ key: 1, channel: 1, locale: 1, version: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    NotificationTemplate.countDocuments(filter),
  ]);
  return {
    results,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getTemplate = async (templateId) => {
  const template = await NotificationTemplate.findById(templateId);
  if (!template) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Notification template not found', true, '', 'NOTIFICATION_TEMPLATE_NOT_FOUND');
  }
  return template;
};

const createDraft = async ({
  key,
  channel,
  locale = 'en',
  subject = null,
  text,
  html = null,
  variables = [],
  actor,
  requestId = null,
}) => {
  const latest = await NotificationTemplate.findOne({ key, channel, locale }).sort({ version: -1 }).select('version').lean();
  const version = (latest ? latest.version : 0) + 1;
  let template;
  try {
    template = await NotificationTemplate.create({
      key,
      channel,
      locale,
      version,
      status: 'draft',
      subject,
      text,
      html,
      variables,
      createdBy: actor ? actor._id || actor.id : null,
      updatedBy: actor ? actor._id || actor.id : null,
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(httpStatus.CONFLICT, 'Template version already exists', true, '', 'TEMPLATE_VERSION_CONFLICT');
    }
    throw error;
  }
  await auditTemplate({ action: 'notification_template.created', template, actor, requestId });
  return template;
};

const updateDraft = async ({ templateId, updates = {}, actor, requestId = null }) => {
  const template = await getTemplate(templateId);
  if (template.status !== 'draft') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only draft templates can be edited',
      true,
      '',
      'NOTIFICATION_TEMPLATE_IMMUTABLE'
    );
  }
  ['subject', 'text', 'html', 'variables'].forEach((field) => {
    if (updates[field] !== undefined) template[field] = updates[field];
  });
  template.updatedBy = actor ? actor._id || actor.id : null;
  await template.save();
  await auditTemplate({ action: 'notification_template.updated', template, actor, requestId });
  return template;
};

const publishTemplate = async ({ templateId, actor, requestId = null }) => {
  const template = await getTemplate(templateId);
  if (template.status === 'published') return template;
  if (template.status !== 'draft') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only draft templates can be published',
      true,
      '',
      'NOTIFICATION_TEMPLATE_NOT_PUBLISHABLE'
    );
  }
  if (template.channel === 'email' && !template.subject) {
    throw invalidTemplate('Email templates require a subject before publishing');
  }
  const now = new Date();
  const previous = await NotificationTemplate.findOne({
    key: template.key,
    channel: template.channel,
    locale: template.locale,
    status: 'published',
    _id: { $ne: template._id },
  });
  if (previous) {
    previous.status = 'archived';
    previous.updatedBy = actor ? actor._id || actor.id : null;
    await previous.save();
  }
  template.status = 'published';
  template.publishedAt = now;
  template.updatedBy = actor ? actor._id || actor.id : null;
  await template.save();
  if (previous) {
    await auditTemplate({
      action: 'notification_template.archived',
      template: previous,
      actor,
      requestId,
      metadata: { supersededBy: String(template._id) },
    });
  }
  await auditTemplate({ action: 'notification_template.published', template, actor, requestId });
  return template;
};

const archiveTemplate = async ({ templateId, actor, requestId = null }) => {
  const template = await getTemplate(templateId);
  if (template.status === 'archived') return template;
  template.status = 'archived';
  template.updatedBy = actor ? actor._id || actor.id : null;
  await template.save();
  await auditTemplate({ action: 'notification_template.archived', template, actor, requestId });
  return template;
};

const previewTemplate = async ({ templateId, payload = {} }) => {
  const template = await getTemplate(templateId);
  const subject = template.subject ? interpolate(template.subject, payload) : null;
  const text = interpolate(template.text, payload);
  return {
    id: template._id,
    key: template.key,
    channel: template.channel,
    locale: template.locale,
    version: template.version,
    status: template.status,
    subject,
    text,
    html: emailHtml({
      channel: template.channel,
      subject,
      text,
      html: template.html ? interpolate(template.html, payload, { htmlEscape: true }) : null,
    }),
  };
};

const resendTemplate = async ({ templateId, recipient, payload = {}, actor, requestId = null, idempotencyKey = null }) => {
  const template = await getTemplate(templateId);
  if (template.status !== 'published') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only published templates can be sent',
      true,
      '',
      'NOTIFICATION_TEMPLATE_NOT_PUBLISHED'
    );
  }
  if (template.channel === 'email' && !validator.isEmail(String(recipient || ''))) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'A valid email recipient is required',
      true,
      '',
      'TEMPLATE_RECIPIENT_INVALID'
    );
  }
  const notification = await notificationService.enqueueGenericNotification({
    type: 'system.generic',
    channel: template.channel,
    recipient,
    template: template.key,
    payload,
    dedupeKey: idempotencyKey
      ? `template-resend:${template._id}:${actor.id}:${hashIdempotencyKey(idempotencyKey)}`
      : `template-resend:${template._id}:${crypto.randomUUID()}`,
    locale: template.locale,
    respectPreferences: false,
  });
  await auditTemplate({
    action: 'notification_template.resent',
    template,
    actor,
    requestId,
    metadata: { notificationId: String(notification._id), recipient, channel: template.channel },
  });
  return notification;
};

module.exports = {
  listTemplates,
  getTemplate,
  createDraft,
  updateDraft,
  publishTemplate,
  archiveTemplate,
  previewTemplate,
  resendTemplate,
};
