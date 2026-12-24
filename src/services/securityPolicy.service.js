const httpStatus = require('http-status');
const config = require('../config/config');
const { SecurityPolicy, MfaCredential } = require('../models');
const ApiError = require('../utils/ApiError');
const { isValidCidr, ipInAnyCidr } = require('../utils/ip');
const roleService = require('./role.service');

const DEFAULT_POLICY = Object.freeze({
  key: 'default',
  mfa: {
    requiredRoles: [],
    challengeExpiryMinutes: 5,
    maxAttempts: 5,
  },
  adminIpAllowlist: {
    enabled: false,
    cidrs: [],
    roles: ['admin'],
  },
  session: {
    accessTokenMinutes: config.jwt.accessExpirationMinutes,
    refreshTokenDays: config.jwt.refreshExpirationDays,
    idleTimeoutMinutes: 0,
    maxActiveSessions: 0,
  },
  audit: {
    retentionDays: config.softDelete.auditRetentionDays,
  },
});

const requiredMfaRoles = () => (config.env === 'production' ? ['admin'] : []);

const cloneDefaults = () => ({
  ...DEFAULT_POLICY,
  mfa: { ...DEFAULT_POLICY.mfa, requiredRoles: requiredMfaRoles() },
  adminIpAllowlist: {
    ...DEFAULT_POLICY.adminIpAllowlist,
    cidrs: [...DEFAULT_POLICY.adminIpAllowlist.cidrs],
    roles: [...DEFAULT_POLICY.adminIpAllowlist.roles],
  },
  session: { ...DEFAULT_POLICY.session },
  audit: { ...DEFAULT_POLICY.audit },
});

const mergePolicy = (doc) => {
  const defaults = cloneDefaults();
  if (!doc) return defaults;
  const merged = {
    ...defaults,
    ...doc,
    mfa: { ...defaults.mfa, ...(doc.mfa || {}) },
    adminIpAllowlist: { ...defaults.adminIpAllowlist, ...(doc.adminIpAllowlist || {}) },
    session: { ...defaults.session, ...(doc.session || {}) },
    audit: { ...defaults.audit, ...(doc.audit || {}) },
  };
  // Production policy is provisioned from the code default, not from an old
  // stored document that omitted administrator MFA. An administrator cannot
  // disable the mandatory production requirement through policy updates.
  merged.mfa.requiredRoles = [...new Set([...defaults.mfa.requiredRoles, ...(merged.mfa.requiredRoles || [])])];
  return merged;
};

const invalidPolicy = (message, code = 'SECURITY_POLICY_INVALID') =>
  new ApiError(httpStatus.BAD_REQUEST, message, true, '', code);

const assertRoleList = async (roles, label) => {
  const results = await Promise.all(roles.map(async (role) => ({ role, exists: await roleService.roleExists(role) })));
  const missing = results.filter((entry) => !entry.exists).map((entry) => entry.role);
  if (missing.length) throw invalidPolicy(`${label} contains unknown roles: ${missing.join(', ')}`, 'UNKNOWN_ROLE');
};

const validatePolicy = async (policy) => {
  const { mfa, adminIpAllowlist, session, audit } = policy;
  if (!Array.isArray(mfa.requiredRoles) || !Array.isArray(adminIpAllowlist.roles)) {
    throw invalidPolicy('Role lists must be arrays');
  }
  if (new Set(mfa.requiredRoles).size !== mfa.requiredRoles.length) {
    throw invalidPolicy('mfa.requiredRoles must not contain duplicates');
  }
  if (new Set(adminIpAllowlist.roles).size !== adminIpAllowlist.roles.length) {
    throw invalidPolicy('adminIpAllowlist.roles must not contain duplicates');
  }
  if (!Number.isInteger(mfa.challengeExpiryMinutes) || mfa.challengeExpiryMinutes < 1 || mfa.challengeExpiryMinutes > 30) {
    throw invalidPolicy('mfa.challengeExpiryMinutes must be between 1 and 30');
  }
  if (!Number.isInteger(mfa.maxAttempts) || mfa.maxAttempts < 1 || mfa.maxAttempts > 10) {
    throw invalidPolicy('mfa.maxAttempts must be between 1 and 10');
  }
  if (!Number.isInteger(session.accessTokenMinutes) || session.accessTokenMinutes < 5 || session.accessTokenMinutes > 720) {
    throw invalidPolicy('session.accessTokenMinutes must be between 5 and 720');
  }
  if (!Number.isInteger(session.refreshTokenDays) || session.refreshTokenDays < 1 || session.refreshTokenDays > 365) {
    throw invalidPolicy('session.refreshTokenDays must be between 1 and 365');
  }
  if (
    !Number.isInteger(session.idleTimeoutMinutes) ||
    session.idleTimeoutMinutes < 0 ||
    session.idleTimeoutMinutes > 10080
  ) {
    throw invalidPolicy('session.idleTimeoutMinutes must be between 0 and 10080');
  }
  if (!Number.isInteger(session.maxActiveSessions) || session.maxActiveSessions < 0 || session.maxActiveSessions > 100) {
    throw invalidPolicy('session.maxActiveSessions must be between 0 and 100');
  }
  if (!Number.isInteger(audit.retentionDays) || audit.retentionDays < 1 || audit.retentionDays > 3650) {
    throw invalidPolicy('audit.retentionDays must be between 1 and 3650');
  }
  if (!Array.isArray(adminIpAllowlist.cidrs) || adminIpAllowlist.cidrs.some((cidr) => !isValidCidr(cidr))) {
    throw invalidPolicy('adminIpAllowlist.cidrs must contain valid IP addresses or CIDR ranges');
  }
  const staticCidrs = config.security.adminIpAllowlistStaticCidrs;
  if (typeof adminIpAllowlist.enabled !== 'boolean') {
    throw invalidPolicy('adminIpAllowlist.enabled must be a boolean');
  }
  if (adminIpAllowlist.enabled && !adminIpAllowlist.cidrs.length && !staticCidrs.length) {
    throw invalidPolicy(
      'Enabling the admin IP policy requires at least one CIDR or ADMIN_IP_ALLOWLIST_STATIC_CIDRS',
      'ADMIN_IP_ALLOWLIST_REQUIRED'
    );
  }
  if (adminIpAllowlist.enabled && !adminIpAllowlist.roles.length) {
    throw invalidPolicy('Enabling the admin IP policy requires at least one protected role');
  }
  await assertRoleList(mfa.requiredRoles, 'mfa.requiredRoles');
  await assertRoleList(adminIpAllowlist.roles, 'adminIpAllowlist.roles');
};

/**
 * Return the effective policy, merging stored values with defaults. The
 * document is deliberately read on each check so security changes take effect
 * immediately across requests.
 * @returns {Promise<Object>}
 */
const getPolicy = async () => {
  const doc = await SecurityPolicy.findOne({ key: 'default' }).lean();
  return mergePolicy(doc);
};

const toPublicPolicy = (policy) => ({
  id: policy._id ? String(policy._id) : null,
  key: policy.key,
  mfa: policy.mfa,
  adminIpAllowlist: policy.adminIpAllowlist,
  session: policy.session,
  audit: policy.audit,
  version: policy.version || 0,
  updatedAt: policy.updatedAt || null,
  updatedBy: policy.updatedBy || null,
  staticAdminIpCidrs: [...config.security.adminIpAllowlistStaticCidrs],
});

const updatePolicy = async (updates = {}, actor = null) => {
  const current = await getPolicy();
  const next = {
    key: 'default',
    mfa: { ...current.mfa, ...(updates.mfa || {}) },
    adminIpAllowlist: { ...current.adminIpAllowlist, ...(updates.adminIpAllowlist || {}) },
    session: { ...current.session, ...(updates.session || {}) },
    audit: { ...current.audit, ...(updates.audit || {}) },
  };
  await validatePolicy(next);
  const version = (current.version || 0) + 1;
  const { key, ...policyFields } = next;
  const updated = await SecurityPolicy.findOneAndUpdate(
    { key },
    {
      $set: {
        ...policyFields,
        version,
        updatedBy: actor ? actor._id || actor.id : null,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  return toPublicPolicy(mergePolicy(updated.toObject()));
};

const getSessionPolicy = async () => (await getPolicy()).session;

const getMfaPolicy = async () => (await getPolicy()).mfa;

const isMfaRequiredForRole = async (role) => {
  if (!role) return false;
  const policy = await getPolicy();
  return policy.mfa.requiredRoles.includes(role);
};

const isMfaEnrolled = async (userId) => {
  if (!userId) return false;
  return Boolean(await MfaCredential.exists({ user: userId, enabled: true }));
};

const isIpAllowedByPolicy = (policy, role, ip) => {
  if (!role) return true;
  if (!policy.adminIpAllowlist.enabled || !policy.adminIpAllowlist.roles.includes(role)) return true;
  const cidrs = [...policy.adminIpAllowlist.cidrs, ...config.security.adminIpAllowlistStaticCidrs];
  return ipInAnyCidr(ip, cidrs);
};

const isAdminIpAllowed = async (role, ip) => isIpAllowedByPolicy(await getPolicy(), role, ip);

module.exports = {
  getPolicy,
  updatePolicy,
  toPublicPolicy,
  getSessionPolicy,
  getMfaPolicy,
  isMfaRequiredForRole,
  isMfaEnrolled,
  isIpAllowedByPolicy,
  isAdminIpAllowed,
};
