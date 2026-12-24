const Joi = require('joi');
const httpStatus = require('http-status');
const analyticsService = require('../analytics.service');
const ApiError = require('../../utils/ApiError');
const { PRODUCT_TIMEZONE } = require('../../utils/productTime');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 3660;
const REPORT_TIMEZONE = PRODUCT_TIMEZONE;
const RELATIVE_RANGE_DAYS = Object.freeze({
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '180d': 180,
  '365d': 365,
});

const invalidParameters = (message) => new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'INVALID_REPORT_PARAMETERS');

const timezoneSchema = () =>
  Joi.string()
    .trim()
    .custom((value, helpers) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
        return value;
      } catch (error) {
        return helpers.message('timezone must be a valid IANA time zone');
      }
    }, 'IANA time zone');

const rangeSchema = ({ currency = false, extra = {} } = {}) =>
  Joi.object({
    from: Joi.date().iso(),
    to: Joi.date().iso(),
    relativeRange: Joi.string().valid(...Object.keys(RELATIVE_RANGE_DAYS)),
    timezone: timezoneSchema().default(REPORT_TIMEZONE),
    ...(currency ? { currency: Joi.string().valid('USD', 'ZiG') } : {}),
    ...extra,
  }).custom((value, helpers) => {
    if (value.relativeRange && (value.from || value.to)) {
      return helpers.message('relativeRange cannot be combined with from or to');
    }
    if (value.from && value.to && new Date(value.from) >= new Date(value.to)) {
      return helpers.message('from must be before to');
    }
    return value;
  });

const reportDefinitions = [
  {
    key: 'analytics.revenue',
    label: 'Revenue over time',
    description: 'Operating cash movements over time, preserving the legacy revenue definition.',
    permission: 'analytics.read',
    version: 1,
    timezone: REPORT_TIMEZONE,
    defaults: { relativeRange: '30d', timezone: REPORT_TIMEZONE, granularity: 'day' },
    parameters: rangeSchema({
      currency: true,
      extra: { granularity: Joi.string().valid('day', 'week', 'month').default('day') },
    }),
    execute: (parameters) => analyticsService.revenueOverTime(parameters),
  },
  {
    key: 'analytics.top-tours',
    label: 'Top tours',
    description: 'Tours ranked by net collected revenue.',
    permission: 'analytics.read',
    version: 1,
    timezone: REPORT_TIMEZONE,
    defaults: { relativeRange: '30d', timezone: REPORT_TIMEZONE, limit: 10 },
    parameters: rangeSchema({
      currency: true,
      extra: { limit: Joi.number().integer().min(1).max(50).default(10) },
    }),
    execute: (parameters) => analyticsService.topTours(parameters),
  },
  {
    key: 'analytics.top-destinations',
    label: 'Top destinations',
    description: 'Destinations ranked by net collected revenue.',
    permission: 'analytics.read',
    version: 1,
    timezone: REPORT_TIMEZONE,
    defaults: { relativeRange: '30d', timezone: REPORT_TIMEZONE, limit: 10 },
    parameters: rangeSchema({
      currency: true,
      extra: { limit: Joi.number().integer().min(1).max(50).default(10) },
    }),
    execute: (parameters) => analyticsService.topDestinations(parameters),
  },
  {
    key: 'analytics.conversion',
    label: 'Booking conversion',
    description: 'Booking-stage counts and conversion rates.',
    permission: 'analytics.read',
    version: 1,
    timezone: REPORT_TIMEZONE,
    defaults: { relativeRange: '30d', timezone: REPORT_TIMEZONE },
    parameters: rangeSchema(),
    execute: (parameters) => analyticsService.bookingConversion(parameters),
  },
  {
    key: 'analytics.cancellations',
    label: 'Cancellations and refunds',
    description: 'Cancellation and refund rates grouped by currency.',
    permission: 'analytics.read',
    version: 1,
    timezone: REPORT_TIMEZONE,
    defaults: { relativeRange: '30d', timezone: REPORT_TIMEZONE },
    parameters: rangeSchema({ currency: true }),
    execute: (parameters) => analyticsService.cancellationsAndRefunds(parameters),
  },
  {
    key: 'analytics.guide-earnings',
    label: 'Guide earnings',
    description: 'Paid operator earnings by recipient and currency.',
    permission: 'analytics.read',
    version: 1,
    timezone: REPORT_TIMEZONE,
    defaults: { relativeRange: '30d', timezone: REPORT_TIMEZONE, limit: 100 },
    parameters: rangeSchema({
      currency: true,
      extra: { limit: Joi.number().integer().min(1).max(500).default(100) },
    }),
    execute: (parameters) => analyticsService.guideEarnings(parameters),
  },
  {
    key: 'ledger.summary',
    label: 'Ledger movement summary',
    description: 'Operating cash, promotional discounts, and gift-card movements by period and currency.',
    permission: 'analytics.read',
    version: 1,
    timezone: REPORT_TIMEZONE,
    defaults: { relativeRange: '30d', timezone: REPORT_TIMEZONE, granularity: 'day' },
    parameters: rangeSchema({
      currency: true,
      extra: { granularity: Joi.string().valid('day', 'week', 'month').default('day') },
    }),
    execute: (parameters) => analyticsService.ledgerSummary(parameters),
  },
];

const definitions = new Map(reportDefinitions.map((definition) => [definition.key, definition]));

const findReportDefinition = (key) => definitions.get(key) || null;

const getReportDefinition = (key) => {
  const definition = findReportDefinition(key);
  if (!definition) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Report not found', true, '', 'REPORT_NOT_FOUND');
  }
  return definition;
};

const listReportDefinitions = () => [...definitions.values()];

const publicReportDefinition = (definition) => ({
  key: definition.key,
  label: definition.label,
  description: definition.description,
  permission: definition.permission,
  version: definition.version,
  timezone: definition.timezone,
  defaults: definition.defaults,
});

const validateParameters = (definition, input, { applyDefaults }) => {
  const { error, value } = definition.parameters.validate(input || {}, {
    abortEarly: false,
    stripUnknown: true,
    convert: true,
    noDefaults: !applyDefaults,
  });
  if (error) {
    throw invalidParameters(`parameters: ${error.details.map((detail) => detail.message).join(', ')}`);
  }
  return value;
};

/**
 * Validate report inputs and resolve both the minimal representation stored on
 * a view and the concrete execution parameters for this run. Date ranges with
 * no explicit bounds are relative and therefore re-evaluated on every run.
 */
const prepareReportParameters = (definition, input = {}, { now = new Date() } = {}) => {
  const explicit = validateParameters(definition, input, { applyDefaults: false });
  const applied = validateParameters(definition, input, { applyDefaults: true });
  const relativeDays = applied.relativeRange
    ? RELATIVE_RANGE_DAYS[applied.relativeRange]
    : RELATIVE_RANGE_DAYS[definition.defaults.relativeRange];
  const from = applied.from ? new Date(applied.from) : null;
  const to = applied.to ? new Date(applied.to) : null;

  let resolvedTo = to;
  let resolvedFrom = from;
  if (resolvedTo && !resolvedFrom) {
    resolvedFrom = new Date(resolvedTo.getTime() - relativeDays * DAY_MS);
  } else if (!resolvedTo) {
    resolvedTo = new Date(now);
    if (!resolvedFrom) {
      resolvedFrom = new Date(resolvedTo.getTime() - relativeDays * DAY_MS);
    }
  }
  if (!resolvedFrom || Number.isNaN(resolvedFrom.getTime()) || Number.isNaN(resolvedTo.getTime())) {
    throw invalidParameters('parameters: from and to must resolve to valid dates');
  }
  if (resolvedFrom >= resolvedTo) {
    throw invalidParameters('parameters: from must be before to');
  }
  if (resolvedTo.getTime() - resolvedFrom.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    throw invalidParameters(`parameters: report ranges are limited to ${MAX_RANGE_DAYS} days`);
  }

  const stored = { ...explicit };
  if (stored.from instanceof Date) stored.from = stored.from.toISOString();
  if (stored.to instanceof Date) stored.to = stored.to.toISOString();
  const effectiveRelativeRange = applied.relativeRange || (!from && !to ? definition.defaults.relativeRange : null);

  return {
    stored,
    resolved: {
      ...applied,
      ...(effectiveRelativeRange ? { relativeRange: effectiveRelativeRange } : {}),
      from: resolvedFrom,
      to: resolvedTo,
    },
  };
};

module.exports = {
  RELATIVE_RANGE_DAYS,
  REPORT_TIMEZONE,
  MAX_RANGE_DAYS,
  findReportDefinition,
  getReportDefinition,
  listReportDefinitions,
  publicReportDefinition,
  prepareReportParameters,
};
