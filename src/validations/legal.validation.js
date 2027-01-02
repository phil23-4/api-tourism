const Joi = require('joi');
const { objectId } = require('./custom.validation');
const {
  LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_STATUSES,
  ACCEPTABLE_LEGAL_DOCUMENT_KINDS,
  POLICY_ACCEPTANCE_CONTEXTS,
  CLIENT_POLICY_ACCEPTANCE_SOURCES,
  LEGAL_DOCUMENT_VERSION_PATTERN,
  LEGAL_DOCUMENT_VERSION_MAX_LENGTH,
  LEGAL_DOCUMENT_BODY_MAX_LENGTH,
  BUSINESS_HOURS_TIMEZONE,
} = require('../config/legal');

const versionSchema = Joi.string().trim().max(LEGAL_DOCUMENT_VERSION_MAX_LENGTH).pattern(LEGAL_DOCUMENT_VERSION_PATTERN);
const timeOfDaySchema = Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/);
const dataSchema = Joi.object().unknown(true).allow(null);

const kindParams = {
  params: Joi.object().keys({
    kind: Joi.string()
      .valid(...LEGAL_DOCUMENT_KINDS)
      .required(),
  }),
};

const documentIdParams = {
  params: Joi.object().keys({
    documentId: Joi.string().custom(objectId).required(),
  }),
};

const listAdminDocuments = {
  query: Joi.object().keys({
    kind: Joi.string().valid(...LEGAL_DOCUMENT_KINDS),
    version: versionSchema,
    status: Joi.string().valid(...LEGAL_DOCUMENT_STATUSES),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const createDocument = {
  body: Joi.object().keys({
    kind: Joi.string()
      .valid(...LEGAL_DOCUMENT_KINDS)
      .required(),
    version: versionSchema.required(),
    effectiveAt: Joi.date().iso().required(),
    bodyMarkdown: Joi.string().min(1).max(LEGAL_DOCUMENT_BODY_MAX_LENGTH).required(),
    data: dataSchema,
  }),
};

const updateDocument = {
  ...documentIdParams,
  body: Joi.object()
    .keys({
      effectiveAt: Joi.date().iso(),
      bodyMarkdown: Joi.string().min(1).max(LEGAL_DOCUMENT_BODY_MAX_LENGTH),
      data: dataSchema,
    })
    .min(1),
};

const retireDocument = {
  ...documentIdParams,
  body: Joi.object().keys({
    reason: Joi.string().trim().min(1).max(500),
  }),
};

const updateSettings = {
  body: Joi.object().keys({
    legalName: Joi.string().trim().min(1).max(200).required(),
    tradingName: Joi.string().trim().min(1).max(200).required(),
    website: Joi.string()
      .trim()
      .uri({ scheme: ['http', 'https'] })
      .max(500)
      .required(),
    supportWhatsApp: Joi.string()
      .trim()
      .pattern(/^\+[1-9]\d{7,14}$/)
      .required(),
    supportEmail: Joi.string().trim().email().max(254).required(),
    dpoContact: Joi.object()
      .keys({
        name: Joi.string().trim().allow('', null).max(200),
        email: Joi.string().trim().email().max(254).required(),
        phone: Joi.string().trim().allow('', null).max(30),
      })
      .required(),
    businessHours: Joi.object()
      .keys({
        timezone: Joi.string().valid(BUSINESS_HOURS_TIMEZONE).default(BUSINESS_HOURS_TIMEZONE),
        schedule: Joi.array()
          .items(
            Joi.object()
              .keys({
                dayOfWeek: Joi.number().integer().min(1).max(7).required(),
                open: timeOfDaySchema.required(),
                close: timeOfDaySchema.required(),
              })
              .custom((value, helpers) =>
                value.open < value.close ? value : helpers.message('Business hours must open before they close')
              )
          )
          .min(1)
          .max(7)
          .required()
          .custom((schedule, helpers) => {
            const seenDays = new Set();
            for (let index = 0; index < schedule.length; index += 1) {
              if (seenDays.has(schedule[index].dayOfWeek)) {
                return helpers.message('Business hours may define each weekday only once');
              }
              seenDays.add(schedule[index].dayOfWeek);
            }
            return schedule;
          }),
      })
      .required(),
    authorisedSignatory: Joi.object()
      .keys({
        name: Joi.string().trim().min(1).max(200).required(),
        title: Joi.string().trim().min(1).max(200).required(),
      })
      .required(),
  }),
};

const recordAcceptance = {
  body: Joi.object().keys({
    kind: Joi.string()
      .valid(...ACCEPTABLE_LEGAL_DOCUMENT_KINDS)
      .required(),
    version: versionSchema.required(),
    checksum: Joi.string()
      .lowercase()
      .pattern(/^[a-f0-9]{64}$/),
    context: Joi.string()
      .valid(...POLICY_ACCEPTANCE_CONTEXTS)
      .required(),
    operatorId: Joi.string().custom(objectId),
    source: Joi.string().valid(...CLIENT_POLICY_ACCEPTANCE_SOURCES),
  }),
};

module.exports = {
  kindParams,
  documentIdParams,
  listAdminDocuments,
  createDocument,
  updateDocument,
  retireDocument,
  updateSettings,
  recordAcceptance,
  publishDocument: documentIdParams,
  getAdminSettings: {},
};
