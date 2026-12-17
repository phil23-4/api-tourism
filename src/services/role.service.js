const { Role } = require('../models');
const { roleRights, builtInRoleDefinitions } = require('../config/roles');
const { permissions, permissionGroups } = require('../config/permissions');

const toPermissionSet = (values = []) => new Set(values.filter(Boolean));

/**
 * Resolve the effective permissions for a role key.
 *
 * Built-in role rights are unioned with the stored Role document so a deploy
 * that adds new granular permissions keeps the built-in administrator role
 * consistent even before an explicit seed job runs. Custom roles use only
 * their stored permissions.
 *
 * @param {string} roleKey
 * @returns {Promise<Set<string>>}
 */
const getGrantedPermissions = async (roleKey) => {
  if (!roleKey) return new Set();
  const role = await Role.findOne({ key: roleKey }).select('permissions').lean();
  const staticRights = roleRights.get(roleKey) || [];
  return toPermissionSet([...staticRights, ...((role && role.permissions) || [])]);
};

/**
 * Resolve the permissions of a user, loading the role document once.
 * @param {{role?: string}|null} user
 * @returns {Promise<Set<string>>}
 */
const getUserPermissions = async (user) => getGrantedPermissions(user && user.role);

/**
 * @param {{role?: string}|null} user
 * @param {string[]} requiredPermissions
 * @returns {Promise<boolean>}
 */
const userHasPermissions = async (user, requiredPermissions = []) => {
  const granted = await getUserPermissions(user);
  return requiredPermissions.every((permission) => granted.has(permission));
};

/**
 * Create or synchronize the built-in Role documents. Built-in roles are
 * intentionally immutable through the role service; this is the only writer.
 * @returns {Promise<void>}
 */
const ensureBuiltInRoles = async () => {
  const operations = builtInRoleDefinitions.map((definition) => ({
    updateOne: {
      filter: { key: definition.key },
      update: {
        $set: {
          name: definition.name,
          description: definition.description,
          permissions: roleRights.get(definition.key) || [],
          isSystem: true,
          version: 1,
        },
      },
      upsert: true,
    },
  }));
  if (!operations.length) return;
  try {
    await Role.bulkWrite(operations, { ordered: false });
  } catch (error) {
    // Two application instances can seed concurrently. The unique role key
    // makes one upsert win; the other only needs to observe the existing row.
    const writeErrors = (error.writeErrors || []).map((entry) => entry.code || (entry.err && entry.err.code));
    if (error.code !== 11000 && !writeErrors.length) throw error;
    if (writeErrors.some((code) => code && code !== 11000)) throw error;
  }
};

const listRoles = async () => {
  const roles = await Role.find().sort({ isSystem: -1, key: 1 }).lean();
  return roles;
};

const getPermissionCatalogue = () => ({
  groups: permissionGroups,
  permissions,
});

module.exports = {
  getGrantedPermissions,
  getUserPermissions,
  userHasPermissions,
  ensureBuiltInRoles,
  listRoles,
  getPermissionCatalogue,
};
