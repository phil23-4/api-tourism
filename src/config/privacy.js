const CONSENT_POLICY_VERSION = '2027-01-01';
const CONSENT_PURPOSES = ['marketing_email', 'marketing_sms', 'marketing_whatsapp'];
const CONSENT_STATUSES = ['granted', 'withdrawn'];
const CONSENT_SOURCES = [
  'account_settings',
  'notification_preferences',
  'unsubscribe_link',
  'erasure',
  'legacy_opt_in',
  'admin',
];
const MARKETING_EMAIL_PURPOSE = 'marketing_email';
const PRIVACY_REQUEST_TYPES = ['access', 'erasure'];
const PRIVACY_REQUEST_STATUSES = ['pending', 'completed', 'rejected', 'cancelled'];
const PRIVACY_REQUEST_DECISIONS = ['approved', 'rejected'];
const DATA_EXPORT_FORMAT_VERSION = '1.0';

module.exports = {
  CONSENT_POLICY_VERSION,
  CONSENT_PURPOSES,
  CONSENT_STATUSES,
  CONSENT_SOURCES,
  MARKETING_EMAIL_PURPOSE,
  PRIVACY_REQUEST_TYPES,
  PRIVACY_REQUEST_STATUSES,
  PRIVACY_REQUEST_DECISIONS,
  DATA_EXPORT_FORMAT_VERSION,
};
