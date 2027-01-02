/**
 * Legal content registry configuration.
 *
 * The five legal/policy document kinds, their acceptance rules, placeholder
 * tokens and required platform settings are declared once here and consumed by
 * models, services, validation and the seed script.
 */
const LEGAL_DOCUMENT_KINDS = [
  'privacy_policy',
  'terms_of_service',
  'refund_policy',
  'partner_agreement_template',
  'park_fee_notice',
];

const LEGAL_DOCUMENT_KIND_DEFINITIONS = Object.freeze({
  privacy_policy: {
    label: 'Privacy Policy',
    acceptable: true,
  },
  terms_of_service: {
    label: 'Terms of Service',
    acceptable: true,
  },
  refund_policy: {
    label: 'Refund and Cancellation Policy',
    acceptable: true,
  },
  partner_agreement_template: {
    label: 'Founding Partner Agreement Template',
    acceptable: false,
  },
  park_fee_notice: {
    label: 'Park and Statutory Fee Notice',
    acceptable: true,
  },
});

const ACCEPTABLE_LEGAL_DOCUMENT_KINDS = LEGAL_DOCUMENT_KINDS.filter(
  (kind) => LEGAL_DOCUMENT_KIND_DEFINITIONS[kind].acceptable
);

const LEGAL_DOCUMENT_STATUSES = ['draft', 'published', 'retired'];

const POLICY_ACCEPTANCE_CONTEXTS = ['account_creation', 'checkout', 'operator_submission'];
const POLICY_ACCEPTANCE_SOURCES = ['web', 'mobile', 'api', 'admin', 'system'];
// Sources a client may claim on the authenticated acceptance endpoint.
const CLIENT_POLICY_ACCEPTANCE_SOURCES = ['web', 'mobile', 'api'];
const POLICY_ACCEPTANCE_SUBJECT_TYPES = ['user', 'operator', 'guest_contact'];
const GUEST_CONTACT_TYPES = ['email', 'phone'];

const LEGAL_DOCUMENT_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const LEGAL_DOCUMENT_VERSION_MAX_LENGTH = 40;
const LEGAL_DOCUMENT_BODY_MAX_LENGTH = 200000;
const LEGAL_DOCUMENT_DATA_MAX_BYTES = 32768;

const BUSINESS_HOURS_TIMEZONE = 'Africa/Harare';
const PLATFORM_SETTINGS_KEY = 'platform';

const REQUIRED_PLATFORM_SETTINGS_PATHS = Object.freeze([
  'legalName',
  'tradingName',
  'website',
  'supportWhatsApp',
  'supportEmail',
  'dpoContact.email',
  'authorisedSignatory.name',
  'authorisedSignatory.title',
  'businessHours.timezone',
  'businessHours.schedule',
]);

/**
 * Placeholder tokens accepted in legal Markdown. `path` resolves against the
 * PlatformSettings document; formatter tokens are resolved by the utility.
 */
const LEGAL_PLACEHOLDERS = Object.freeze({
  'platform.legalName': { path: 'legalName' },
  'platform.tradingName': { path: 'tradingName' },
  'platform.website': { path: 'website' },
  'platform.supportWhatsApp': { path: 'supportWhatsApp' },
  'platform.supportEmail': { path: 'supportEmail' },
  'platform.dpoName': { path: 'dpoContact.name' },
  'platform.dpoEmail': { path: 'dpoContact.email' },
  'platform.dpoPhone': { path: 'dpoContact.phone' },
  'platform.signatoryName': { path: 'authorisedSignatory.name' },
  'platform.signatoryTitle': { path: 'authorisedSignatory.title' },
  'platform.businessHours': { formatter: 'businessHours' },
  'document.effectiveDate': { formatter: 'effectiveDate' },
  'document.version': { formatter: 'version' },
});

const isLegalDocumentKind = (kind) => LEGAL_DOCUMENT_KINDS.includes(kind);
const isAcceptableLegalDocumentKind = (kind) => ACCEPTABLE_LEGAL_DOCUMENT_KINDS.includes(kind);
const legalDocumentLabel = (kind) =>
  LEGAL_DOCUMENT_KIND_DEFINITIONS[kind] ? LEGAL_DOCUMENT_KIND_DEFINITIONS[kind].label : kind;

module.exports = {
  LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_KIND_DEFINITIONS,
  ACCEPTABLE_LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_STATUSES,
  POLICY_ACCEPTANCE_CONTEXTS,
  POLICY_ACCEPTANCE_SOURCES,
  CLIENT_POLICY_ACCEPTANCE_SOURCES,
  POLICY_ACCEPTANCE_SUBJECT_TYPES,
  GUEST_CONTACT_TYPES,
  LEGAL_DOCUMENT_VERSION_PATTERN,
  LEGAL_DOCUMENT_VERSION_MAX_LENGTH,
  LEGAL_DOCUMENT_BODY_MAX_LENGTH,
  LEGAL_DOCUMENT_DATA_MAX_BYTES,
  BUSINESS_HOURS_TIMEZONE,
  PLATFORM_SETTINGS_KEY,
  REQUIRED_PLATFORM_SETTINGS_PATHS,
  LEGAL_PLACEHOLDERS,
  isLegalDocumentKind,
  isAcceptableLegalDocumentKind,
  legalDocumentLabel,
};
