const httpStatus = require('http-status');
const { Role, User } = require('../models');
const { roleRights, builtInRoleDefinitions } = require('../config/roles');
const { permissions, permissionGroups, PERMISSION_SET, legacyRights, isKnownPermission } = require('../config/permissions');
const ApiError = require('../utils/ApiError');
const roleManagerGuard = require('./roleManagerGuard.service');

const builtInRoles = new Map(builtInRoleDefinitions.map((definition) => [definition.key, definition]));
const legacyPermissionSet = new Set(legacyRights);

const toPermissionSet = (values = []) => new Set(values.filter(Boolean));
const combinePermissions = (key, storedPermissions = []) => [
  ...new Set([...(roleRights.get(key) || []), ...storedPermissions]),
];

const roleCanManageRoles = (rolePermissions = []) =>
  rolePermissions.includes('roles.manage') || rolePermissions.includes('manageUsers');

const invalidPermissions = (message = 'permissions must be unique and use the permission catalogue') =>
  new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'INVALID_ROLE_PERMISSIONS');

const normalizePermissions = (value) => {
  if (!Array.isArray(value) || new Set(value).size !== value.length) throw invalidPermissions();
  if (value.some((permission) => typeof permission !== 'string' || !PERMISSION_SET.has(permission))) {
    throw invalidPermissions();
  }
  return value;
};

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
  return toPermissionSet(combinePermissions(roleKey, (role && role.permissions) || []));
};

/**
 * Resolve the permissions of a user, loading the role document once.
 * @param {{role?: string}|null} user
 * @returns {Promise<Set<string>>}
 */
const getUserPermissions = async (user) => getGrantedPermissions(user && user.role);

/**
 * Describe the access a user actually has, using the same resolver as
 * authorization. Unknown stored values are omitted because no route can
 * require them.
 *
 * @param {{_id?: unknown, id?: unknown, role?: string}|null} user
 * @returns {Promise<{subjectId: string|null, role: string|null, permissions: string[], rights: string[]}>}
 */
const getEffectivePermissions = async (user) => {
  const granted = await getUserPermissions(user);
  return {
    subjectId: user ? String(user._id || user.id) : null,
    role: (user && user.role) || null,
    permissions: [...granted].filter((permission) => PERMISSION_SET.has(permission)).sort(),
    rights: [...granted].filter((permission) => legacyPermissionSet.has(permission)).sort(),
  };
};

const actorPermissions = async (actor) => {
  if (!actor) return new Set();
  return getUserPermissions(actor);
};

const missingEffectiveRights = async (actor, targetPermissions) => {
  const granted = await actorPermissions(actor);
  return [...new Set(targetPermissions)]
    .filter((permission) => isKnownPermission(permission))
    .filter((permission) => !granted.has(permission));
};

const assertActorCanGrant = async (actor, targetPermissions) => {
  if (!actor) return;
  const missing = await missingEffectiveRights(actor, targetPermissions);
  if (missing.length) {
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'You cannot grant rights you do not hold',
      true,
      '',
      'ROLE_PERMISSION_ESCALATION'
    );
  }
};

const assertActorCanManage = async (actor, targetPermissions) => {
  if (!actor) return;
  const missing = await missingEffectiveRights(actor, targetPermissions);
  if (missing.length) {
    throw new ApiError(
      httpStatus.FORBIDDEN,
      'You cannot manage a role with rights you do not hold',
      true,
      '',
      'ROLE_PERMISSION_ESCALATION'
    );
  }
};

/**
 * @param {{role?: string}|null} user
 * @param {string[]} requiredPermissions
 * @returns {Promise<boolean>}
 */
const userHasPermissions = async (user, requiredPermissions = []) => {
  const granted = await getUserPermissions(user);
  return requiredPermissions.every((permission) => granted.has(permission));
};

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
    const writeErrors = (error.writeErrors || []).map((entry) => entry.code || (entry.err && entry.err.code));
    if (error.code !== 11000 && !writeErrors.length) throw error;
    if (writeErrors.some((code) => code && code !== 11000)) throw error;
  }
};

const toRoleView = (key, doc = null, userCount = 0) => {
  const definition = builtInRoles.get(key);
  const rolePermissions = doc ? combinePermissions(key, doc.permissions || []) : [...(roleRights.get(key) || [])];
  return {
    id: doc ? doc._id : key,
    key,
    name: doc ? doc.name : definition && definition.name,
    description: doc ? doc.description : definition && definition.description,
    permissions: rolePermissions,
    isSystem: Boolean((doc && doc.isSystem) || definition),
    version: doc ? doc.version : 1,
    userCount,
    createdAt: doc ? doc.createdAt : null,
    updatedAt: doc ? doc.updatedAt : null,
  };
};

const getRole = async (key) => {
  const doc = await Role.findOne({ key }).lean();
  if (!doc && !builtInRoles.has(key)) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Role not found', true, '', 'ROLE_NOT_FOUND');
  }
  const userCount = await User.countDocuments({ role: key });
  return toRoleView(key, doc, userCount);
};

const listRoles = async () => {
  const docs = await Role.find().lean();
  const byKey = new Map(docs.map((doc) => [doc.key, doc]));
  const keys = [...new Set([...builtInRoles.keys(), ...docs.map((doc) => doc.key)])];
  const withCounts = await Promise.all(
    keys.map(async (key) => toRoleView(key, byKey.get(key), await User.countDocuments({ role: key })))
  );
  return withCounts.sort((left, right) => {
    if (left.isSystem !== right.isSystem) return left.isSystem ? -1 : 1;
    return left.key.localeCompare(right.key);
  });
};

const getPermissionCatalogue = () => ({
  groups: permissionGroups,
  permissions,
});

const roleExists = async (key) => {
  if (!key) return false;
  if (roleRights.has(key)) return true;
  return Boolean(await Role.exists({ key }));
};

const getManagerRoleKeys = async () => {
  const configured = await Role.find().select('key permissions').lean();
  const keys = new Set(['admin']);
  configured.forEach((role) => {
    if (roleCanManageRoles(combinePermissions(role.key, role.permissions || []))) keys.add(role.key);
  });
  if (roleCanManageRoles(roleRights.get('admin') || [])) keys.add('admin');
  return [...keys];
};

const createRole = async ({ key, name, description = null, permissions: rolePermissions = [], actor }) => {
  if (key === 'permissions') {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Role key is reserved', true, '', 'ROLE_KEY_RESERVED');
  }
  if (builtInRoles.has(key) || (await Role.exists({ key }))) {
    throw new ApiError(httpStatus.CONFLICT, 'Role already exists', true, '', 'ROLE_ALREADY_EXISTS');
  }
  const normalizedPermissions = normalizePermissions(rolePermissions);
  await assertActorCanGrant(actor, normalizedPermissions);
  return Role.create({
    key,
    name,
    description,
    permissions: normalizedPermissions,
    isSystem: false,
    createdBy: actor ? actor._id || actor.id : null,
    updatedBy: actor ? actor._id || actor.id : null,
  });
};

const assertLastRoleManagerRemains = async ({ editingKey, nextPermissions, hadManagerAccess }) => {
  if (!hadManagerAccess || roleCanManageRoles(nextPermissions)) return;
  const roleUsers = await User.countDocuments({ role: editingKey });
  if (!roleUsers) return;
  const managerKeys = (await getManagerRoleKeys()).filter((key) => key !== editingKey);
  const otherManagers = managerKeys.length ? await User.countDocuments({ role: { $in: managerKeys } }) : 0;
  if (!otherManagers) {
    throw new ApiError(httpStatus.CONFLICT, 'At least one role manager must remain', true, '', 'LAST_ROLE_MANAGER');
  }
};

const updateRole = async (key, updates = {}, actor = null) =>
  roleManagerGuard.withGuard(async () => {
    if (builtInRoles.has(key)) {
      throw new ApiError(httpStatus.CONFLICT, 'Built-in roles are immutable', true, '', 'SYSTEM_ROLE_IMMUTABLE');
    }
    const role = await Role.findOne({ key });
    if (!role) throw new ApiError(httpStatus.NOT_FOUND, 'Role not found', true, '', 'ROLE_NOT_FOUND');
    if (role.isSystem) {
      throw new ApiError(httpStatus.CONFLICT, 'Built-in roles are immutable', true, '', 'SYSTEM_ROLE_IMMUTABLE');
    }
    const currentPermissions = [...(await getGrantedPermissions(key))];
    await assertActorCanManage(actor, currentPermissions);
    const nextPermissions =
      updates.permissions === undefined ? currentPermissions : normalizePermissions(updates.permissions);
    await assertActorCanGrant(actor, nextPermissions);
    await assertLastRoleManagerRemains({
      editingKey: key,
      nextPermissions,
      hadManagerAccess: roleCanManageRoles(currentPermissions),
    });
    if (updates.name !== undefined) role.name = updates.name;
    if (updates.description !== undefined) role.description = updates.description;
    if (updates.permissions !== undefined) role.permissions = nextPermissions;
    role.version = (role.version || 1) + 1;
    role.updatedBy = actor ? actor._id || actor.id : null;
    await role.save();
    return role;
  });

const deleteRole = async (key, actor = null) => {
  if (builtInRoles.has(key)) {
    throw new ApiError(httpStatus.CONFLICT, 'Built-in roles cannot be deleted', true, '', 'SYSTEM_ROLE_IMMUTABLE');
  }
  const role = await Role.findOne({ key });
  if (!role) throw new ApiError(httpStatus.NOT_FOUND, 'Role not found', true, '', 'ROLE_NOT_FOUND');
  if (role.isSystem) {
    throw new ApiError(httpStatus.CONFLICT, 'Built-in roles cannot be deleted', true, '', 'SYSTEM_ROLE_IMMUTABLE');
  }
  await assertActorCanManage(actor, [...(await getGrantedPermissions(key))]);
  const assigned = await User.exists({ role: key });
  if (assigned) {
    throw new ApiError(httpStatus.CONFLICT, 'Role is assigned to users', true, '', 'ROLE_IN_USE');
  }
  await Role.deleteOne({ _id: role._id });
  return role;
};

module.exports = {
  getGrantedPermissions,
  getUserPermissions,
  getEffectivePermissions,
  userHasPermissions,
  ensureBuiltInRoles,
  listRoles,
  getRole,
  createRole,
  updateRole,
  deleteRole,
  getPermissionCatalogue,
  roleExists,
  roleCanManageRoles,
  getManagerRoleKeys,
  assertActorCanGrant,
  assertActorCanManage,
};
