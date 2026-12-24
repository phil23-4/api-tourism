const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Role } = require('../../src/models');
const roleService = require('../../src/services/role.service');
const { PERMISSIONS, legacyRights } = require('../../src/config/permissions');
const { insertUsers, userOne, admin } = require('../fixtures/user.fixture');
const { userOneAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Roles and permission enforcement', () => {
  test('ensureBuiltInRoles creates synchronized system roles', async () => {
    await roleService.ensureBuiltInRoles();
    await roleService.ensureBuiltInRoles();

    const roles = await Role.find().sort({ key: 1 });
    expect(roles.map((role) => role.key)).toEqual(['admin', 'guide', 'leadGuide', 'user']);
    expect(roles.every((role) => role.isSystem)).toBe(true);
    const adminRole = roles.find((role) => role.key === 'admin');
    expect(adminRole.permissions).toEqual(
      expect.arrayContaining(['approvals.decide', 'exports.create', ...PERMISSIONS, ...legacyRights])
    );
    expect(adminRole.permissions).toEqual(expect.arrayContaining(['manageUsers', 'managePayments']));
  });

  test('a custom role grants only its stored permissions', async () => {
    await Role.create({ key: 'supportAgent', name: 'Support agent', permissions: ['support.read'] });

    const granted = await roleService.getGrantedPermissions('supportAgent');
    expect(granted).toEqual(new Set(['support.read']));
  });

  test('the Role model rejects permissions outside the catalogue', async () => {
    await expect(
      Role.create({ key: 'unknownPermissions', name: 'Unknown permissions', permissions: ['made.up.permission'] })
    ).rejects.toThrow(/permission catalogue/);
  });

  test('administrative operations require the granular permission', async () => {
    await insertUsers([userOne, admin]);

    await request(app)
      .get('/v1/admin/bulk-operations')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    await request(app)
      .get('/v1/admin/bulk-operations')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });

  test('audit events accept the extended operation taxonomy and reject unknown values', async () => {
    const event = await AuditEvent.create({
      action: 'approval.approved',
      resourceType: 'approval_request',
      resourceId: userOne._id,
      metadata: { operation: 'bulk_operation' },
    });
    expect(event.action).toBe('approval.approved');

    await expect(
      AuditEvent.create({
        action: 'not.a.real.action',
        resourceType: 'approval_request',
        resourceId: userOne._id,
      })
    ).rejects.toThrow(/not.a.real.action/);
  });
});
