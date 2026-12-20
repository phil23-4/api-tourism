const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { roleService, auditService } = require('../services');

const list = catchAsync(async (req, res) => {
  const roles = await roleService.listRoles();
  res.status(httpStatus.OK).json({ status: 'success', roles });
});

const get = catchAsync(async (req, res) => {
  const role = await roleService.getRole(req.params.roleKey);
  res.status(httpStatus.OK).json({ status: 'success', role });
});

const getPermissions = catchAsync(async (req, res) => {
  res.status(httpStatus.OK).json({ status: 'success', ...roleService.getPermissionCatalogue() });
});

const create = catchAsync(async (req, res) => {
  const created = await roleService.createRole({ ...req.body, actor: req.user });
  const role = await roleService.getRole(created.key);
  await auditService.recordAuditSafe({
    action: 'role.created',
    resourceType: 'role',
    resourceId: created._id,
    actor: req.user,
    requestId: req.id,
    metadata: { key: role.key, name: role.name, permissions: role.permissions },
  });
  res.status(httpStatus.CREATED).json({ status: 'success', role });
});

const update = catchAsync(async (req, res) => {
  const updated = await roleService.updateRole(req.params.roleKey, req.body, req.user);
  const role = await roleService.getRole(updated.key);
  await auditService.recordAuditSafe({
    action: 'role.updated',
    resourceType: 'role',
    resourceId: updated._id,
    actor: req.user,
    requestId: req.id,
    metadata: {
      key: role.key,
      name: role.name,
      permissions: role.permissions,
      version: role.version,
      changed: Object.keys(req.body),
    },
  });
  res.status(httpStatus.OK).json({ status: 'success', role });
});

const remove = catchAsync(async (req, res) => {
  const role = await roleService.deleteRole(req.params.roleKey, req.user);
  await auditService.recordAuditSafe({
    action: 'role.deleted',
    resourceType: 'role',
    resourceId: role._id,
    actor: req.user,
    requestId: req.id,
    metadata: { key: role.key, name: role.name },
  });
  res.status(httpStatus.NO_CONTENT).send();
});

module.exports = { list, get, getPermissions, create, update, remove };
