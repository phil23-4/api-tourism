const httpStatus = require('http-status');
const { PlatformSettings } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');
const { BUSINESS_HOURS_TIMEZONE, PLATFORM_SETTINGS_KEY, REQUIRED_PLATFORM_SETTINGS_PATHS } = require('../config/legal');

const actorIdOf = (actor) => {
  if (!actor) return null;
  return actor._id || actor.id || null;
};

const SETTINGS_FIELDS = [
  'legalName',
  'tradingName',
  'website',
  'supportWhatsApp',
  'supportEmail',
  'dpoContact',
  'businessHours',
  'authorisedSignatory',
];

const valueAtPath = (source, path) => {
  if (!source) return undefined;
  return path.split('.').reduce((current, key) => {
    if (current === null || current === undefined) return undefined;
    return current[key];
  }, source);
};

const isMissingValue = (value) => {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
};

const getSettings = async () => PlatformSettings.findOne({ key: PLATFORM_SETTINGS_KEY });

const listMissingRequiredSettings = (settings) => {
  if (!settings) return [...REQUIRED_PLATFORM_SETTINGS_PATHS];
  const source = typeof settings.toObject === 'function' ? settings.toObject() : settings;
  return REQUIRED_PLATFORM_SETTINGS_PATHS.filter((path) => isMissingValue(valueAtPath(source, path)));
};

/**
 * Return the singleton platform settings, or throw when any field required to
 * resolve legal document placeholders is missing.
 */
const requireCompleteSettings = async () => {
  const settings = await getSettings();
  const missing = listMissingRequiredSettings(settings);
  if (missing.length) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Platform settings are incomplete; missing: ${missing.join(', ')}`,
      true,
      '',
      'PLATFORM_SETTINGS_INCOMPLETE'
    );
  }
  return settings;
};

const canonicalize = (value) => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => ({ ...result, [key]: canonicalize(value[key]) }), {});
  }
  return value;
};

const stableStringify = (value) => JSON.stringify(canonicalize(value));

const changedFieldNames = (existing, updates) => {
  if (!existing) return Object.keys(updates);
  const existingPlain = typeof existing.toObject === 'function' ? existing.toObject() : existing;
  return Object.keys(updates).filter((field) => stableStringify(existingPlain[field]) !== stableStringify(updates[field]));
};

/**
 * Create or replace the singleton platform settings document. Only field names
 * are written to the audit event; contact values are not duplicated there.
 */
const upsertSettings = async ({ updates, actor = null, requestId = null }) => {
  const allowedUpdates = {};
  SETTINGS_FIELDS.forEach((field) => {
    if (updates[field] !== undefined) allowedUpdates[field] = updates[field];
  });
  if (allowedUpdates.businessHours) {
    allowedUpdates.businessHours = {
      ...allowedUpdates.businessHours,
      timezone: BUSINESS_HOURS_TIMEZONE,
    };
  }
  const existing = await getSettings();
  const changedFields = changedFieldNames(existing, allowedUpdates);
  if (existing && changedFields.length === 0) return existing;

  const payload = {
    ...allowedUpdates,
    updatedBy: actorIdOf(actor),
  };

  const candidate = existing ? { ...existing.toObject(), ...payload } : { key: PLATFORM_SETTINGS_KEY, ...payload };
  const missing = listMissingRequiredSettings(candidate);
  if (missing.length) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Platform settings are incomplete; missing: ${missing.join(', ')}`,
      true,
      '',
      'PLATFORM_SETTINGS_INCOMPLETE'
    );
  }

  let settings = existing || new PlatformSettings({ key: PLATFORM_SETTINGS_KEY });
  settings.set(payload);
  try {
    await settings.save();
  } catch (error) {
    // Two admins saving the first settings document can race the upsert.
    if (error.code !== 11000 || existing) throw error;
    settings = await PlatformSettings.findOne({ key: PLATFORM_SETTINGS_KEY });
    settings.set(payload);
    await settings.save();
  }

  await auditService.recordAuditSafe({
    action: 'platform_settings.updated',
    resourceType: 'platform_settings',
    resourceId: settings._id,
    actor,
    requestId,
    metadata: { fields: changedFields },
  });
  return settings;
};

module.exports = {
  getSettings,
  listMissingRequiredSettings,
  requireCompleteSettings,
  upsertSettings,
};
