const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, ExportJob, SecurityPolicy } = require('../../src/models');
const auditService = require('../../src/services/audit.service');
const exportService = require('../../src/services/export.service');
const securityPolicyService = require('../../src/services/securityPolicy.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Security policy and audit controls', () => {
  test('returns defaults and lets an admin update MFA, IP, session, and audit settings', async () => {
    await insertUsers([admin]);
    const initial = await request(app)
      .get('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(initial.body.policy).toMatchObject({
      mfa: { requiredRoles: [], challengeExpiryMinutes: 5, maxAttempts: 5 },
      adminIpAllowlist: { enabled: false, cidrs: [], roles: ['admin'] },
      session: {
        accessTokenMinutes: config.jwt.accessExpirationMinutes,
        refreshTokenDays: config.jwt.refreshExpirationDays,
        idleTimeoutMinutes: 0,
        maxActiveSessions: 0,
      },
      audit: { retentionDays: config.softDelete.auditRetentionDays },
    });

    const oldEvent = await AuditEvent.create({
      action: 'user.created',
      resourceType: 'user',
      resourceId: userOne._id,
      expireAt: new Date(Date.now() + 365 * DAY_MS),
    });
    const oldDate = new Date(Date.now() - 20 * DAY_MS);
    await AuditEvent.collection.updateOne({ _id: oldEvent._id }, { $set: { createdAt: oldDate } });

    const updated = await request(app)
      .patch('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({
        mfa: { requiredRoles: [], challengeExpiryMinutes: 7, maxAttempts: 4 },
        adminIpAllowlist: { enabled: true, cidrs: ['127.0.0.0/8'], roles: ['admin'] },
        session: {
          accessTokenMinutes: 45,
          refreshTokenDays: 14,
          idleTimeoutMinutes: 20,
          maxActiveSessions: 3,
        },
        audit: { retentionDays: 30 },
      })
      .expect(httpStatus.OK);
    expect(updated.body.retentionChanged).toBe(true);
    expect(updated.body.policy).toMatchObject({
      mfa: { requiredRoles: [], challengeExpiryMinutes: 7, maxAttempts: 4 },
      adminIpAllowlist: { enabled: true, cidrs: ['127.0.0.0/8'], roles: ['admin'] },
      session: { accessTokenMinutes: 45, refreshTokenDays: 14, idleTimeoutMinutes: 20, maxActiveSessions: 3 },
      audit: { retentionDays: 30 },
    });
    expect(updated.body.policy.version).toBe(1);
    expect(await SecurityPolicy.countDocuments()).toBe(1);

    const recalculated = await AuditEvent.findById(oldEvent._id);
    expect(recalculated.expireAt.getTime()).toBeCloseTo(oldDate.getTime() + 30 * DAY_MS, -3);
    expect(
      await AuditEvent.countDocuments({
        action: {
          $in: [
            'security.mfa_policy_updated',
            'security.ip_allowlist_updated',
            'security.session_policy_updated',
            'security.audit_retention_updated',
            'security.policy_updated',
          ],
        },
      })
    ).toBe(5);

    // The policy now allows loopback admin traffic.
    await request(app)
      .get('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
  });

  test('validates policy values and rejects non-admin access', async () => {
    await insertUsers([admin, userOne]);

    const badCidr = await request(app)
      .patch('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ adminIpAllowlist: { cidrs: ['not-a-cidr'] } })
      .expect(httpStatus.BAD_REQUEST);
    expect(badCidr.body.errorCode).toBe('SECURITY_POLICY_INVALID');

    const emptyAllowlist = await request(app)
      .patch('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ adminIpAllowlist: { enabled: true, cidrs: [] } })
      .expect(httpStatus.BAD_REQUEST);
    expect(emptyAllowlist.body.errorCode).toBe('ADMIN_IP_ALLOWLIST_REQUIRED');

    const unknownRole = await request(app)
      .patch('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ mfa: { requiredRoles: ['missingRole'] } })
      .expect(httpStatus.BAD_REQUEST);
    expect(unknownRole.body.errorCode).toBe('UNKNOWN_ROLE');

    await request(app)
      .get('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });

  test('enforces the admin IP allowlist on login and authenticated admin requests', async () => {
    await insertUsers([admin, userOne]);
    await securityPolicyService.updatePolicy({
      adminIpAllowlist: { enabled: true, cidrs: ['10.0.0.0/8'], roles: ['admin'] },
    });

    const deniedLogin = await request(app)
      .post('/v1/auth/login')
      .send({ email: admin.email, password: admin.password })
      .expect(httpStatus.FORBIDDEN);
    expect(deniedLogin.body.errorCode).toBe('ADMIN_IP_DENIED');

    await request(app)
      .get('/v1/admin/security/policy')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    expect(await AuditEvent.countDocuments({ action: 'security.ip_access_denied' })).toBeGreaterThanOrEqual(2);

    // Roles outside the policy's role list remain unaffected.
    await request(app).get('/v1/users/me').set('Authorization', `Bearer ${userOneAccessToken}`).expect(httpStatus.OK);
  });

  test('creates an audited CSV export of audit events', async () => {
    await insertUsers([admin, userOne]);
    await AuditEvent.create({
      action: 'user.created',
      resourceType: 'user',
      resourceId: userOne._id,
    });

    const created = await request(app)
      .post('/v1/admin/security/audit-exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ format: 'csv', filters: { action: 'user.created' } })
      .expect(httpStatus.ACCEPTED);
    expect(created.body.exportJob.kind).toBe('audit.events');
    expect(await AuditEvent.countDocuments({ action: 'security.audit_export_created' })).toBe(1);

    await exportService.processQueued();
    expect((await ExportJob.findById(created.body.exportJob.id)).status).toBe('completed');
    const download = await request(app)
      .get(`/v1/admin/exports/${created.body.exportJob.id}/download`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(download.text).toContain('user.created');

    await request(app)
      .post('/v1/admin/security/audit-exports')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ format: 'csv' })
      .expect(httpStatus.FORBIDDEN);
  });

  test('recalculates existing event expiry using the configured retention period', async () => {
    const event = await AuditEvent.create({
      action: 'user.created',
      resourceType: 'user',
      resourceId: userOne._id,
    });
    const createdAt = new Date(Date.now() - 10 * DAY_MS);
    await AuditEvent.collection.updateOne({ _id: event._id }, { $set: { createdAt } });

    expect(await auditService.applyRetentionPolicy(15)).toBe(1);
    const updated = await AuditEvent.findById(event._id);
    expect(updated.expireAt.getTime()).toBeCloseTo(createdAt.getTime() + 15 * DAY_MS, -3);
  });
});
