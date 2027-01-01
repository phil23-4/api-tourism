const httpStatus = require('http-status');
const { CONSENT_POLICY_VERSION, CONSENT_PURPOSES, CONSENT_SOURCES, MARKETING_EMAIL_PURPOSE } = require('../config/privacy');
const { ConsentRecord, User } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');

const assertPurpose = (purpose) => {
  if (!CONSENT_PURPOSES.includes(purpose)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Unknown consent purpose', true, '', 'UNKNOWN_CONSENT_PURPOSE');
  }
};

const assertSource = (source) => {
  if (!CONSENT_SOURCES.includes(source)) throw new Error(`Unknown consent source: ${source}`);
};

const syncMarketingPreference = async (userId, granted) => {
  await User.updateOne({ _id: { $eq: userId } }, { $set: { 'notificationPreferences.marketing': granted } });
};

const viewFor = (purpose, record, legacyMarketingGranted) => {
  if (record) {
    return {
      purpose,
      status: record.status,
      policyVersion: record.policyVersion,
      source: record.source,
      grantedAt: record.grantedAt || null,
      withdrawnAt: record.withdrawnAt || null,
      updatedAt: record.updatedAt || null,
      history: (record.history || []).map((entry) => ({
        status: entry.status,
        policyVersion: entry.policyVersion,
        source: entry.source,
        at: entry.at,
      })),
    };
  }

  const legacyGranted = purpose === MARKETING_EMAIL_PURPOSE && legacyMarketingGranted === true;
  return {
    purpose,
    status: legacyGranted ? 'granted' : 'withdrawn',
    policyVersion: legacyGranted ? 'legacy-opt-in' : CONSENT_POLICY_VERSION,
    source: legacyGranted ? 'legacy_opt_in' : null,
    grantedAt: null,
    withdrawnAt: null,
    updatedAt: null,
    history: [],
  };
};

/**
 * Current consent state for every known purpose, with the full recorded
 * history. A marketing opt-in that predates the consent ledger is surfaced as
 * legacy evidence until the backfill migration creates its record.
 */
const listConsents = async (userId) => {
  const [user, records] = await Promise.all([
    User.findById(userId).select('notificationPreferences').lean(),
    ConsentRecord.find({ user: { $eq: userId } }).lean(),
  ]);
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found', true, '', 'USER_NOT_FOUND');

  const byPurpose = new Map(records.map((record) => [record.purpose, record]));
  const legacyMarketingGranted = Boolean(user.notificationPreferences && user.notificationPreferences.marketing === true);
  return {
    policyVersion: CONSENT_POLICY_VERSION,
    consents: CONSENT_PURPOSES.map((purpose) => viewFor(purpose, byPurpose.get(purpose), legacyMarketingGranted)),
  };
};

const getConsent = async (userId, purpose) => {
  assertPurpose(purpose);
  const { consents, policyVersion } = await listConsents(userId);
  return {
    policyVersion,
    consent: consents.find((entry) => entry.purpose === purpose),
  };
};

/**
 * Record a consent change. Repeating the current status (or applying a
 * withdrawal to an already-withdrawn purpose) is idempotent and does not add a
 * duplicate history entry. The marketing_email purpose is mirrored into the
 * legacy notification preference used by the announcement audience query.
 */
const setConsent = async ({ userId, purpose, granted, source = 'account_settings', actor = null, requestId = null }) => {
  assertPurpose(purpose);
  assertSource(source);
  if (typeof granted !== 'boolean') {
    throw new ApiError(httpStatus.BAD_REQUEST, 'granted must be a boolean', true, '', 'INVALID_CONSENT_VALUE');
  }

  const status = granted ? 'granted' : 'withdrawn';
  const filter = { user: { $eq: userId }, purpose: { $eq: purpose } };
  const existing = await ConsentRecord.findOne(filter);
  if (existing && existing.status === status) {
    if (purpose === MARKETING_EMAIL_PURPOSE) await syncMarketingPreference(userId, granted);
    return existing;
  }

  const now = new Date();
  const entry = { status, policyVersion: CONSENT_POLICY_VERSION, source, at: now };
  let grantedAt = null;
  if (granted) grantedAt = now;
  else if (existing) grantedAt = existing.grantedAt;
  const fields = {
    status,
    policyVersion: CONSENT_POLICY_VERSION,
    source,
    grantedAt,
    withdrawnAt: granted ? null : now,
  };

  let record;
  try {
    record = await ConsentRecord.findOneAndUpdate(
      filter,
      {
        $set: fields,
        $push: { history: entry },
        $setOnInsert: { user: userId, purpose },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    record = await ConsentRecord.findOneAndUpdate(
      filter,
      { $set: fields, $push: { history: entry } },
      { returnDocument: 'after' }
    );
  }

  if (purpose === MARKETING_EMAIL_PURPOSE) await syncMarketingPreference(userId, granted);
  await auditService.recordAuditSafe({
    action: granted ? 'consent.granted' : 'consent.withdrawn',
    resourceType: 'consent_record',
    resourceId: record._id,
    actor,
    requestId,
    metadata: { purpose, policyVersion: CONSENT_POLICY_VERSION, source },
  });
  return record;
};

const syncMarketingPreferenceConsent = ({ userId, granted, actor = null, requestId = null }) =>
  setConsent({
    userId,
    purpose: MARKETING_EMAIL_PURPOSE,
    granted,
    source: 'notification_preferences',
    actor,
    requestId,
  });

const withdrawForErasure = ({ userId, actor = null, requestId = null }) =>
  Promise.all(
    CONSENT_PURPOSES.map((purpose) => setConsent({ userId, purpose, granted: false, source: 'erasure', actor, requestId }))
  );

const withdrawForUnsubscribe = async ({ userId, scope }) => {
  let purposes = [];
  if (scope === 'all') purposes = CONSENT_PURPOSES;
  else if (scope === 'marketing') purposes = [MARKETING_EMAIL_PURPOSE];
  await Promise.all(purposes.map((purpose) => setConsent({ userId, purpose, granted: false, source: 'unsubscribe_link' })));
};

module.exports = {
  CONSENT_POLICY_VERSION,
  listConsents,
  getConsent,
  setConsent,
  syncMarketingPreferenceConsent,
  withdrawForErasure,
  withdrawForUnsubscribe,
};
