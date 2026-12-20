const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Role, User } = require('../../src/models');
const { insertUsers, admin, userOne, userTwo } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken, userTwoAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createRole = (body) =>
  request(app).post('/v1/admin/roles').set('Authorization', `Bearer ${adminAccessToken}`).send(body);

describe('Custom roles and role management', () => {
  test('lists the permission catalogue and built-in roles', async () => {
    await insertUsers([admin]);

    const roles = await request(app)
      .get('/v1/admin/roles')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(roles.body.roles.map((role) => role.key)).toEqual(
      expect.arrayContaining(['admin', 'guide', 'leadGuide', 'user'])
    );
    expect(roles.body.roles.find((role) => role.key === 'admin')).toMatchObject({
      isSystem: true,
      userCount: 1,
    });

    const catalogue = await request(app)
      .get('/v1/admin/roles/permissions')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(catalogue.body.permissions.map((permission) => permission.key)).toEqual(
      expect.arrayContaining(['roles.manage', 'security.manage', 'support.read'])
    );
    expect(catalogue.body.groups.length).toBeGreaterThan(0);
  });

  test('creates, updates, audits, and deletes a custom role', async () => {
    await insertUsers([admin]);
    const created = await createRole({
      key: 'supportAgent',
      name: 'Support agent',
      description: 'Handles customer inquiries',
      permissions: ['support.read', 'support.reply'],
    }).expect(httpStatus.CREATED);
    expect(created.body.role).toMatchObject({
      key: 'supportAgent',
      permissions: ['support.read', 'support.reply'],
      isSystem: false,
      version: 1,
      userCount: 0,
    });

    await createRole({ key: 'supportAgent', name: 'Duplicate', permissions: [] }).expect(httpStatus.CONFLICT);

    const updated = await request(app)
      .patch('/v1/admin/roles/supportAgent')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ name: 'Customer support', permissions: ['support.read', 'support.manage'] })
      .expect(httpStatus.OK);
    expect(updated.body.role).toMatchObject({
      name: 'Customer support',
      permissions: ['support.read', 'support.manage'],
      version: 2,
    });
    expect(await AuditEvent.countDocuments({ action: 'role.created' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'role.updated' })).toBe(1);

    await request(app)
      .patch('/v1/admin/roles/admin')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ name: 'Changed' })
      .expect(httpStatus.CONFLICT);
    await request(app)
      .delete('/v1/admin/roles/admin')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.CONFLICT);

    await request(app)
      .delete('/v1/admin/roles/supportAgent')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);
    expect(await AuditEvent.countDocuments({ action: 'role.deleted' })).toBe(1);
  });

  test('rejects legacy rights and unknown permissions on custom roles', async () => {
    await insertUsers([admin]);
    await createRole({ key: 'legacyRole', name: 'Legacy', permissions: ['manageUsers'] }).expect(httpStatus.BAD_REQUEST);
    await createRole({ key: 'unknownRole', name: 'Unknown', permissions: ['made.up'] }).expect(httpStatus.BAD_REQUEST);
  });

  test('assigns a custom role and uses its granular permissions', async () => {
    await insertUsers([admin, userOne]);
    await createRole({
      key: 'supportAgent',
      name: 'Support agent',
      permissions: ['support.read', 'roles.read'],
    }).expect(httpStatus.CREATED);

    await request(app)
      .patch(`/v1/users/${userOne._id}/role`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ role: 'supportAgent' })
      .expect(httpStatus.OK);
    expect((await User.findById(userOne._id)).role).toBe('supportAgent');

    await request(app).get('/v1/admin/roles').set('Authorization', `Bearer ${userOneAccessToken}`).expect(httpStatus.OK);
    await request(app)
      .get('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);

    const inUse = await request(app)
      .delete('/v1/admin/roles/supportAgent')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.CONFLICT);
    expect(inUse.body.errorCode).toBe('ROLE_IN_USE');

    const summary = await request(app)
      .get('/v1/admin/summary')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(summary.body.summary.users.byRole.supportAgent).toBe(1);
  });

  test('prevents a custom role manager from granting permissions they lack', async () => {
    await insertUsers([admin, userTwo]);
    await createRole({
      key: 'roleManager',
      name: 'Role manager',
      permissions: ['roles.manage', 'roles.read'],
    }).expect(httpStatus.CREATED);
    await request(app)
      .patch(`/v1/users/${userTwo._id}/role`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ role: 'roleManager' })
      .expect(httpStatus.OK);

    const escalation = await request(app)
      .patch(`/v1/users/${userTwo._id}/role`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ role: 'admin' })
      .expect(httpStatus.FORBIDDEN);
    expect(escalation.body.errorCode).toBe('ROLE_PERMISSION_ESCALATION');

    const createEscalation = await request(app)
      .post('/v1/admin/roles')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ key: 'securityRole', name: 'Security role', permissions: ['security.manage'] })
      .expect(httpStatus.FORBIDDEN);
    expect(createEscalation.body.errorCode).toBe('ROLE_PERMISSION_ESCALATION');
    expect((await User.findById(userTwo._id)).role).toBe('roleManager');
  });

  test('protects the last role manager even when that manager uses a custom role', async () => {
    await Role.create({
      key: 'roleManager',
      name: 'Role manager',
      permissions: ['roles.manage', 'roles.read'],
    });
    await insertUsers([{ ...userOne, role: 'roleManager' }]);

    const demote = await request(app)
      .patch(`/v1/users/${userOne._id}/role`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ role: 'guide' })
      .expect(httpStatus.CONFLICT);
    expect(demote.body.errorCode).toBe('LAST_ADMIN');
    expect((await User.findById(userOne._id)).role).toBe('roleManager');
  });
});
