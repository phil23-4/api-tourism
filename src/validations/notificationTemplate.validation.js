const Joi = require('joi');
const { objectId } = require('./custom.validation');

const templateKey = Joi.string()
  .trim()
  .pattern(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/)
  .required();
const channel = Joi.string().valid('email', 'sms', 'whatsapp').required();
const locale = Joi.string()
  .trim()
  // eslint-disable-next-line security/detect-unsafe-regex
  .pattern(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/)
  .default('en');
const variables = Joi.array()
  .items(
    Joi.string()
      .trim()
      .max(100)
      .pattern(/^[a-zA-Z0-9_.]+$/)
  )
  .unique();

const listTemplates = {
  query: Joi.object().keys({
    key: Joi.string().trim().max(120),
    channel: Joi.string().valid('email', 'sms', 'whatsapp'),
    locale: Joi.string().trim().max(20),
    status: Joi.string().valid('draft', 'published', 'archived'),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const templateId = {
  params: Joi.object().keys({
    templateId: Joi.string().custom(objectId).required(),
  }),
};

const createTemplate = {
  body: Joi.object().keys({
    key: templateKey,
    channel,
    locale,
    subject: Joi.string().trim().max(300).allow(null),
    text: Joi.string().max(50000).required(),
    html: Joi.string().max(200000).allow(null),
    variables: variables.default([]),
  }),
};

const updateTemplate = {
  ...templateId,
  body: Joi.object()
    .keys({
      subject: Joi.string().trim().max(300).allow(null),
      text: Joi.string().max(50000),
      html: Joi.string().max(200000).allow(null),
      variables,
    })
    .min(1),
};

const previewTemplate = {
  ...templateId,
  body: Joi.object()
    .keys({
      payload: Joi.object().unknown(true).default({}),
    })
    .default({}),
};

const resendTemplate = {
  ...templateId,
  body: Joi.object().keys({
    recipient: Joi.string().trim().min(3).max(254).required(),
    payload: Joi.object().unknown(true).default({}),
  }),
};

module.exports = { listTemplates, templateId, createTemplate, updateTemplate, previewTemplate, resendTemplate };
