const request = require('supertest');
const httpStatus = require('http-status');
const moment = require('moment');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Role } = require('../../src/models');
const roleService = require('../../src/services/role.service');
const tokenService = require('../../src/services/token.service');
const config = require('../../src/config/config');
const { tokenTypes } = require('../../src/config/tokens');
const { auditActions, auditResourceTypes } = require('../../src/config/audit');
const { PERMISSIONS, permissionGroups, legacyRights } = require('../../src/config/permissions');
const { roleRights } = require('../../src/config/roles');
const auditEventValidation = require('../../src/validations/auditEvent.validation');
const { insertUsers, userOne, admin, generateUsername } = require('../fixtures/user.fixture');
const { userOneAccessToken, adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const operationalReadPermissions = ['bookings.read', 'payments.read', 'payouts.read', 'people.read', 'reviews.read'];

const accessTokenFor = (user) => {
  const expires = moment().add(config.jwt.accessExpirationMinutes, 'minutes');
  return tokenService.generateToken(user._id, expires, tokenTypes.ACCESS);
};

const createCustomUser = (role, email) => ({
  ...userOne,
  _id: new mongoose.Types.ObjectId(),
  username: generateUsername(),
  email,
  role,
});

describe('Audit filter taxonomy validation', () => {
  test('accepts every declared audit action and resource type', () => {
    const schema = auditEventValidation.list.query;
    auditActions.forEach((action) => {
      expect(schema.validate({ action }).error).toBeUndefined();
    });
    auditResourceTypes.forEach((resourceType) => {
      expect(schema.validate({ resourceType }).error).toBeUndefined();
    });
  });

  test('the list endpoint filters by expanded taxonomy values and rejects unknown ones', async () => {
    await insertUsers([admin]);
    await AuditEvent.create({
      action: 'approval.approved',
      resourceType: 'approval_request',
      resourceId: admin._id,
      actorId: admin._id,
    });

    const found = await request(app)
      .get('/v1/audit-events')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .query({ action: 'approval.approved', resourceType: 'approval_request' })
      .expect(httpStatus.OK);

    expect(found.body.auditEvents.totalResults).toBe(1);
    expect(found.body.auditEvents.results[0].action).toBe('approval.approved');
    expect(found.body.auditEvents.results[0].resourceType).toBe('approval_request');

    const badAction = await request(app)
      .get('/v1/audit-events')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .query({ action: 'not.a.real.action' })
      .expect(httpStatus.BAD_REQUEST);
    expect(badAction.body.errorCode).toBe('VALIDATION_ERROR');

    const badResourceType = await request(app)
      .get('/v1/audit-events')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .query({ resourceType: 'not_a_real_resource' })
      .expect(httpStatus.BAD_REQUEST);
    expect(badResourceType.body.errorCode).toBe('VALIDATION_ERROR');
  });
});

describe('Effective permissions for the signed-in user', () => {
  test('requires authentication', async () => {
    await request(app).get('/v1/users/me/permissions').expect(httpStatus.UNAUTHORIZED);
  });

  test('returns the built-in admin union and legacy rights without storing every grant', async () => {
    await Role.create({
      key: 'admin',
      name: 'Administrator',
      permissions: ['support.read'],
      isSystem: true,
    });
    await insertUsers([admin]);

    const res = await request(app)
      .get('/v1/users/me/permissions')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.status).toBe('success');
    expect(res.body.subjectId).toBe(admin._id.toString());
    expect(res.body.role).toBe('admin');
    expect(res.body.permissions).toEqual([...PERMISSIONS].sort());
    expect(new Set(res.body.permissions).size).toBe(res.body.permissions.length);
    const expectedRights = [...roleRights.get('admin')].filter((right) => legacyRights.includes(right)).sort();
    expect(res.body.rights).toEqual(expectedRights);
  });

  test('is available to a custom role with no legacy manageUser right and is self-only', async () => {
    await Role.create({
      key: 'supportAgent',
      name: 'Support agent',
      permissions: ['support.reply', 'support.read'],
    });
    const supportUser = createCustomUser('supportAgent', 'support.agent@example.com');
    await insertUsers([supportUser, userOne]);

    const res = await request(app)
      .get('/v1/users/me/permissions')
      .query({ userId: userOne._id.toString() })
      .set('Authorization', `Bearer ${accessTokenFor(supportUser)}`)
      .expect(httpStatus.OK);

    expect(res.body.subjectId).toBe(supportUser._id.toString());
    expect(res.body.role).toBe('supportAgent');
    expect(res.body.permissions).toEqual(['support.read', 'support.reply']);
    expect(res.body.rights).toEqual([]);
  });

  test('omits stored values that are outside the known catalogues', async () => {
    await Role.collection.insertOne({
      key: 'legacyReader',
      name: 'Legacy reader',
      permissions: ['support.read', 'retired.permission'],
      isSystem: false,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const legacyUser = createCustomUser('legacyReader', 'legacy.reader@example.com');
    await insertUsers([legacyUser]);

    const res = await request(app)
      .get('/v1/users/me/permissions')
      .set('Authorization', `Bearer ${accessTokenFor(legacyUser)}`)
      .expect(httpStatus.OK);

    expect(res.body.permissions).toEqual(['support.read']);
    expect(res.body.rights).toEqual([]);
  });

  test('returns a user built-in role rights without inventing granular permissions', async () => {
    await insertUsers([userOne]);

    const res = await request(app)
      .get('/v1/users/me/permissions')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.permissions).toEqual([]);
    expect(res.body.rights).toEqual([...roleRights.get('user')].filter((right) => legacyRights.includes(right)).sort());
  });
});

describe('Operational data permission groundwork', () => {
  test('publishes the domain read permissions and gives them to the built-in admin role', async () => {
    expect(PERMISSIONS).toEqual(expect.arrayContaining(operationalReadPermissions));
    const group = permissionGroups.find((entry) => entry.key === 'operational-data');
    expect(group).toBeDefined();
    expect(group.permissions.map((entry) => entry.key)).toEqual(operationalReadPermissions);

    await roleService.ensureBuiltInRoles();
    await roleService.ensureBuiltInRoles();
    const adminRole = await Role.findOne({ key: 'admin' }).lean();
    expect(adminRole.permissions).toEqual(expect.arrayContaining(operationalReadPermissions));

    const customRole = await Role.create({
      key: 'dataExporter',
      name: 'Data exporter',
      permissions: operationalReadPermissions,
    });
    expect(customRole.permissions).toEqual(operationalReadPermissions);
  });
});
