const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Role, User } = require('../../src/models');
const { PERMISSIONS } = require('../../src/config/permissions');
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

  test('prevents a roles.manage-only manager from assigning guide, leadGuide, or admin', async () => {
    await insertUsers([admin, userOne, userTwo]);
    await createRole({
      key: 'roleAssigner',
      name: 'Role assigner',
      permissions: ['roles.manage'],
    }).expect(httpStatus.CREATED);
    await request(app)
      .patch(`/v1/users/${userTwo._id}/role`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ role: 'roleAssigner' })
      .expect(httpStatus.OK);

    const attempted = ['guide', 'leadGuide', 'admin'];
    // The legacy-right-bearing roles must not be assignable with only the
    // granular roles.manage grant.
    const failures = await Promise.all(
      attempted.map(async (role) => {
        const response = await request(app)
          .patch(`/v1/users/${userOne._id}/role`)
          .set('Authorization', `Bearer ${userTwoAccessToken}`)
          .send({ role });
        return { role, status: response.status, errorCode: response.body.errorCode };
      })
    );
    expect(failures).toEqual(
      attempted.map((role) => ({ role, status: httpStatus.FORBIDDEN, errorCode: 'ROLE_PERMISSION_ESCALATION' }))
    );
    expect((await User.findById(userOne._id)).role).toBe('user');
  });

  test('prevents an all-granular manager from assigning admin or removing guide rights', async () => {
    await insertUsers([admin, { ...userOne, role: 'guide' }, userTwo]);
    await createRole({
      key: 'allGranular',
      name: 'All granular permissions',
      permissions: PERMISSIONS,
    }).expect(httpStatus.CREATED);
    await createRole({
      key: 'supportAgent',
      name: 'Support agent',
      permissions: ['support.read'],
    }).expect(httpStatus.CREATED);
    await request(app)
      .patch(`/v1/users/${userTwo._id}/role`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ role: 'allGranular' })
      .expect(httpStatus.OK);

    const promote = await request(app)
      .patch(`/v1/users/${userOne._id}/role`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ role: 'admin' })
      .expect(httpStatus.FORBIDDEN);
    expect(promote.body.errorCode).toBe('ROLE_PERMISSION_ESCALATION');

    const demote = await request(app)
      .patch(`/v1/users/${userOne._id}/role`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ role: 'supportAgent' })
      .expect(httpStatus.FORBIDDEN);
    expect(demote.body.errorCode).toBe('ROLE_PERMISSION_ESCALATION');
    expect((await User.findById(userOne._id)).role).toBe('guide');

    // A subset grant is still allowed once the previous role carries no
    // legacy rights the manager lacks.
    await createRole({ key: 'startRole', name: 'Starting role', permissions: [] }).expect(httpStatus.CREATED);
    await request(app)
      .patch(`/v1/users/${userOne._id}/role`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ role: 'startRole' })
      .expect(httpStatus.OK);
    await request(app)
      .patch(`/v1/users/${userOne._id}/role`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ role: 'supportAgent' })
      .expect(httpStatus.OK);
    expect((await User.findById(userOne._id)).role).toBe('supportAgent');
  });

  test('prevents a role manager from upgrading a custom role beyond their rights', async () => {
    await insertUsers([admin, userTwo]);
    await createRole({
      key: 'roleManager',
      name: 'Role manager',
      permissions: ['roles.manage', 'support.read'],
    }).expect(httpStatus.CREATED);
    await createRole({
      key: 'supportAgent',
      name: 'Support agent',
      permissions: ['support.read'],
    }).expect(httpStatus.CREATED);
    await request(app)
      .patch(`/v1/users/${userTwo._id}/role`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ role: 'roleManager' })
      .expect(httpStatus.OK);

    const updateEscalation = await request(app)
      .patch('/v1/admin/roles/supportAgent')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ permissions: ['support.read', 'security.manage'] })
      .expect(httpStatus.FORBIDDEN);
    expect(updateEscalation.body.errorCode).toBe('ROLE_PERMISSION_ESCALATION');
    expect((await Role.findOne({ key: 'supportAgent' })).permissions).toEqual(['support.read']);
  });

  test('prevents a legacy manageUsers-only manager from creating a more privileged user', async () => {
    await insertUsers([admin, userTwo]);
    await Role.create({
      key: 'legacyUserManager',
      name: 'Legacy user manager',
      permissions: ['manageUsers'],
    });
    await request(app)
      .patch(`/v1/users/${userTwo._id}/role`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ role: 'legacyUserManager' })
      .expect(httpStatus.OK);

    const email = 'auth1-escalated-user@example.com';
    const created = await request(app)
      .post('/v1/users')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .send({ username: 'auth1escalated', email, password: 'password1', role: 'guide' })
      .expect(httpStatus.FORBIDDEN);
    expect(created.body.errorCode).toBe('ROLE_PERMISSION_ESCALATION');
    expect(await User.exists({ email })).toBeNull();
  });

  test('protects the last role manager even when that manager uses a custom role', async () => {
    await Role.create({
      key: 'roleManager',
      name: 'Role manager',
      permissions: ['roles.manage', 'roles.read'],
    });
    await Role.create({
      key: 'viewer',
      name: 'Viewer',
      permissions: ['roles.read'],
    });
    await insertUsers([{ ...userOne, role: 'roleManager' }]);

    const demote = await request(app)
      .patch(`/v1/users/${userOne._id}/role`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ role: 'viewer' })
      .expect(httpStatus.CONFLICT);
    expect(demote.body.errorCode).toBe('LAST_ADMIN');
    expect((await User.findById(userOne._id)).role).toBe('roleManager');
  });
});
