/**
 * Permission catalogue for the administrative API.
 *
 * Permission keys are intentionally independent from the legacy role-right
 * names. Existing routes still use `auth('manageUsers')` and similar rights;
 * the Role model stores both the migrated rights and these granular
 * permissions so the two systems can coexist during the migration.
 */
const permissionGroups = [
  {
    key: 'access',
    label: 'Access and security',
    permissions: [
      { key: 'roles.read', label: 'View roles and permissions', risk: 'medium' },
      { key: 'roles.manage', label: 'Create and change roles', risk: 'high' },
      { key: 'audit.read', label: 'View audit events', risk: 'medium' },
      { key: 'audit.export', label: 'Export audit events', risk: 'high' },
      { key: 'security.read', label: 'View security policy', risk: 'high' },
      { key: 'security.manage', label: 'Manage security policy', risk: 'high' },
    ],
  },
  {
    key: 'operations',
    label: 'Operations',
    permissions: [
      { key: 'operations.read', label: 'View bulk operations', risk: 'low' },
      { key: 'operations.create', label: 'Start bulk operations', risk: 'high' },
      { key: 'operations.cancel', label: 'Cancel bulk operations', risk: 'high' },
      { key: 'approvals.read', label: 'View approval requests', risk: 'low' },
      { key: 'approvals.decide', label: 'Approve or reject approval requests', risk: 'high' },
      { key: 'exports.read', label: 'View export jobs', risk: 'low' },
      { key: 'exports.create', label: 'Create export jobs', risk: 'medium' },
      { key: 'exports.download', label: 'Download export files', risk: 'high' },
      { key: 'jobs.read', label: 'View job heartbeats and locks', risk: 'low' },
      { key: 'apiClients.read', label: 'View partner API clients and usage', risk: 'medium' },
      { key: 'apiClients.manage', label: 'Create, rotate, and revoke partner API clients', risk: 'high' },
      { key: 'webhooks.outbound.read', label: 'View outbound webhook endpoints and deliveries', risk: 'medium' },
      { key: 'webhooks.outbound.manage', label: 'Manage outbound webhook endpoints and retries', risk: 'high' },
    ],
  },
  {
    key: 'customer-operations',
    label: 'Customer operations',
    permissions: [
      { key: 'notifications.read', label: 'View notification delivery records', risk: 'medium' },
      { key: 'notifications.manage', label: 'Retry and manage notifications', risk: 'high' },
      { key: 'support.read', label: 'View support tickets', risk: 'medium' },
      { key: 'support.reply', label: 'Reply to support tickets', risk: 'medium' },
      { key: 'support.manage', label: 'Assign and close support tickets', risk: 'medium' },
      { key: 'templates.read', label: 'View notification templates', risk: 'low' },
      { key: 'templates.manage', label: 'Create and publish notification templates', risk: 'high' },
      { key: 'announcements.manage', label: 'Create and send announcements', risk: 'high' },
    ],
  },
  {
    key: 'privacy',
    label: 'Privacy and data rights',
    permissions: [
      { key: 'privacy.read', label: 'View privacy requests and consent records', risk: 'medium' },
      { key: 'privacy.manage', label: 'Decide erasure requests and manage consent records', risk: 'high' },
    ],
  },
  {
    key: 'finance',
    label: 'Finance',
    permissions: [
      { key: 'webhooks.read', label: 'View webhook events', risk: 'medium' },
      { key: 'webhooks.replay', label: 'Replay webhook events', risk: 'high' },
      { key: 'reconciliation.read', label: 'View reconciliation runs', risk: 'medium' },
      { key: 'reconciliation.manage', label: 'Import settlements and resolve exceptions', risk: 'high' },
      { key: 'promotions.manage', label: 'Manage promotional codes', risk: 'high' },
      { key: 'giftcards.manage', label: 'Issue and manage gift cards', risk: 'high' },
      { key: 'invoices.read', label: 'View invoices and credit notes', risk: 'medium' },
      { key: 'invoices.manage', label: 'Issue invoices and credit notes', risk: 'high' },
      { key: 'accounting.read', label: 'View accounting exports', risk: 'medium' },
      { key: 'accounting.export', label: 'Create accounting exports', risk: 'high' },
      { key: 'analytics.read', label: 'View analytics and reports', risk: 'medium' },
    ],
  },
  {
    key: 'content',
    label: 'Content, legal, and deletion',
    permissions: [
      { key: 'media.read', label: 'Browse the media library', risk: 'low' },
      { key: 'media.manage', label: 'Upload, attach, and edit media', risk: 'medium' },
      { key: 'media.cleanup', label: 'Run orphan media cleanup', risk: 'high' },
      { key: 'deletionBatches.read', label: 'View deletion batches', risk: 'medium' },
      { key: 'deletionBatches.manage', label: 'Restore or purge deletion batches', risk: 'high' },
      { key: 'legal.read', label: 'View legal document versions and platform settings', risk: 'medium' },
      { key: 'legal.publish', label: 'Publish and retire legal documents and edit platform settings', risk: 'high' },
    ],
  },
  {
    key: 'operational-data',
    label: 'Operational data access',
    permissions: [
      { key: 'bookings.read', label: 'View and export booking records', risk: 'medium' },
      { key: 'payments.read', label: 'View and export payment records', risk: 'high' },
      { key: 'payouts.read', label: 'View and export payout records', risk: 'high' },
      { key: 'people.read', label: 'View and export people records', risk: 'high' },
      { key: 'reviews.read', label: 'View and export review records', risk: 'medium' },
    ],
  },
];

const permissions = permissionGroups.flatMap((group) =>
  group.permissions.map((permission) => ({ ...permission, group: group.key, groupLabel: group.label }))
);

const PERMISSIONS = Object.freeze(permissions.map((permission) => permission.key));
const PERMISSION_SET = new Set(PERMISSIONS);

const legacyRights = Object.freeze([
  'viewAttractions',
  'createReview',
  'manageReviews',
  'deleteReview',
  'manageUser',
  'getUsers',
  'manageUsers',
  'manageDestinations',
  'manageAttractions',
  'manageTours',
  'manageBookings',
  'managePayments',
  'manageGuides',
]);

const knownPermissions = new Set([...PERMISSIONS, ...legacyRights]);

const isKnownPermission = (permission) => knownPermissions.has(permission);

module.exports = {
  permissionGroups,
  permissions,
  PERMISSIONS,
  PERMISSION_SET,
  legacyRights,
  isKnownPermission,
};
