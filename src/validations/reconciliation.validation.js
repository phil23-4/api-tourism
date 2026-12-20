/* eslint-disable no-restricted-syntax */
const Joi = require('joi');
const { objectId } = require('./custom.validation');

const reportId = {
  params: Joi.object().keys({
    reportId: Joi.string().custom(objectId).required(),
  }),
};

const runId = {
  params: Joi.object().keys({
    runId: Joi.string().custom(objectId).required(),
  }),
};

const exceptionId = {
  params: Joi.object().keys({
    exceptionId: Joi.string().custom(objectId).required(),
  }),
};

const entry = Joi.object().keys({
  providerTransactionId: Joi.string().trim().min(1).max(200).required(),
  type: Joi.string().valid('payment', 'refund', 'payout').required(),
  amountMinor: Joi.number().integer().min(1).required(),
  currency: Joi.string().valid('USD', 'ZiG').required(),
  status: Joi.string().valid('settled', 'pending', 'reversed', 'failed').required(),
  occurredAt: Joi.date().iso().required(),
  feeMinor: Joi.number().integer().min(0).default(0),
  reference: Joi.string().trim().max(200).allow(null),
  metadata: Joi.object().unknown(true),
});

const importReport = {
  body: Joi.object()
    .keys({
      provider: Joi.string().valid('stripe', 'paynow').required(),
      periodStart: Joi.date().iso().required(),
      periodEnd: Joi.date().iso().required(),
      source: Joi.string().trim().max(254).allow(null),
      entries: Joi.array().items(entry).min(1).max(5000).required(),
      metadata: Joi.object().unknown(true),
    })
    .custom((value, helpers) => {
      if (new Date(value.periodStart) >= new Date(value.periodEnd)) {
        return helpers.message('periodStart must be before periodEnd');
      }
      const keys = new Set();
      for (const row of value.entries) {
        const key = `${row.type}:${row.providerTransactionId}`;
        if (keys.has(key)) return helpers.message('entries must not repeat the same type and providerTransactionId');
        keys.add(key);
      }
      return value;
    }),
};

const importCsvReport = {
  body: Joi.object()
    .keys({
      provider: Joi.string().valid('stripe', 'paynow').required(),
      periodStart: Joi.date().iso().required(),
      periodEnd: Joi.date().iso().required(),
      source: Joi.string().trim().max(254).allow(null, ''),
    })
    .custom((value, helpers) => {
      if (new Date(value.periodStart) >= new Date(value.periodEnd)) {
        return helpers.message('periodStart must be before periodEnd');
      }
      return value;
    }),
};

const listReports = {
  query: Joi.object().keys({
    provider: Joi.string().valid('stripe', 'paynow'),
    status: Joi.string().valid('imported', 'processed', 'failed'),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const runReconciliation = {
  body: Joi.object().keys({
    reportId: Joi.string().custom(objectId).required(),
    includeUnreportedLocal: Joi.boolean().default(true),
  }),
};

const listRuns = {
  query: Joi.object().keys({
    status: Joi.string().valid('running', 'completed', 'failed'),
    provider: Joi.string().valid('stripe', 'paynow'),
    report: Joi.string().custom(objectId),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const listExceptions = {
  query: Joi.object().keys({
    status: Joi.string().valid('open', 'resolved'),
    code: Joi.string().valid(
      'missing_local_record',
      'amount_mismatch',
      'currency_mismatch',
      'status_mismatch',
      'missing_ledger_entry',
      'unreported_local_record'
    ),
    run: Joi.string().custom(objectId),
    provider: Joi.string().valid('stripe', 'paynow'),
    page: Joi.number().integer().min(1),
    limit: Joi.number().integer().min(1).max(100),
  }),
};

const resolveException = {
  ...exceptionId,
  body: Joi.object().keys({
    resolution: Joi.string().trim().min(1).max(1000).required(),
  }),
};

module.exports = {
  reportId,
  runId,
  exceptionId,
  importReport,
  importCsvReport,
  listReports,
  runReconciliation,
  listRuns,
  listExceptions,
  resolveException,
};
