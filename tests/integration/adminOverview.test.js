const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const {
  ApprovalRequest,
  ExportJob,
  JobHeartbeat,
  JobLock,
  Role,
  SupportTicket,
  User,
  WebhookEvent,
} = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createOverviewFixtures = async () => {
  const now = Date.now();
  const requestedBy = admin._id;
  await insertUsers([admin]);

  await ApprovalRequest.create([
    {
      action: 'test.approval',
      resourceType: 'test_record',
      payloadHash: 'a'.repeat(64),
      requestedBy,
      status: 'pending',
      expiresAt: new Date(now + 60 * 60 * 1000),
    },
    {
      action: 'test.approval',
      resourceType: 'test_record',
      payloadHash: 'b'.repeat(64),
      requestedBy,
      status: 'pending',
      expiresAt: new Date(now + 30 * 60 * 60 * 1000),
    },
    {
      action: 'test.approval',
      resourceType: 'test_record',
      payloadHash: 'c'.repeat(64),
      requestedBy,
      status: 'pending',
      expiresAt: new Date(now - 60 * 60 * 1000),
    },
    {
      action: 'test.approval',
      resourceType: 'test_record',
      payloadHash: 'd'.repeat(64),
      requestedBy,
      status: 'approved',
      expiresAt: new Date(now + 60 * 60 * 1000),
    },
  ]);

  await SupportTicket.create([
    { reference: 'SUP-1', subject: 'New unassigned', status: 'new', assignee: null },
    { reference: 'SUP-2', subject: 'New assigned', status: 'new', assignee: admin._id },
    { reference: 'SUP-3', subject: 'Open one', status: 'open', assignee: null },
    { reference: 'SUP-4', subject: 'Open two', status: 'open', assignee: null },
    { reference: 'SUP-5', subject: 'Pending assigned', status: 'pending', assignee: admin._id },
    { reference: 'SUP-6', subject: 'Resolved unassigned', status: 'resolved', assignee: null },
    { reference: 'SUP-7', subject: 'Closed assigned', status: 'closed', assignee: admin._id },
  ]);

  const webhookStatuses = ['processing', 'processing', 'processed', 'processed', 'processed', 'failed', 'failed', 'ignored'];
  await WebhookEvent.create(
    webhookStatuses.map((status, index) => ({
      provider: 'stripe',
      eventId: `evt_overview_${index}`,
      status,
    }))
  );

  const exportStatuses = [
    'queued',
    'queued',
    'processing',
    'completed',
    'completed',
    'completed',
    'completed',
    'failed',
    'expired',
    'expired',
  ];
  await ExportJob.create(
    exportStatuses.map((status) => ({
      kind: 'test.export',
      requestedBy,
      status,
    }))
  );

  await JobHeartbeat.create([
    { name: 'notifications:send', lastSuccessAt: new Date(now - 30 * 1000) },
    { name: 'exports:process', lastSuccessAt: new Date(now - 60 * 60 * 1000) },
    {
      name: 'operations:process',
      lastSuccessAt: new Date(now - 5 * 60 * 1000),
      lastErrorAt: new Date(now - 2 * 60 * 1000),
      lastError: 'worker failure',
    },
    { name: 'reconcile-soft-deletes', lastSuccessAt: new Date(now - 3 * 60 * 60 * 1000) },
    { name: 'unknown:job', lastSuccessAt: new Date(now - 1000) },
  ]);
  await JobLock.create([
    { key: 'exports:process', owner: 'worker-1', expiresAt: new Date(now + 10 * 60 * 1000) },
    { key: 'notifications:send', owner: 'worker-2', expiresAt: new Date(now - 60 * 1000) },
  ]);
};

const facetCases = [
  ['approvals.read', 'approvals'],
  ['support.read', 'support'],
  ['webhooks.read', 'webhooks'],
  ['exports.read', 'exports'],
  ['jobs.read', 'jobs'],
];

describe('Admin overview counters', () => {
  test('returns all permitted operational facets with their defined counts', async () => {
    await createOverviewFixtures();

    const res = await request(app)
      .get('/v1/admin/overview')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.status).toBe('success');
    expect(new Date(res.body.overview.generatedAt).toISOString()).toBe(res.body.overview.generatedAt);
    expect(res.body.overview.counters).toEqual({
      approvals: { pending: 3, expiringSoon: 1 },
      support: {
        unassigned: 3,
        byStatus: { new: 2, open: 2, pending: 1, resolved: 1, closed: 1 },
      },
      webhooks: {
        byStatus: { processing: 2, processed: 3, failed: 2, ignored: 1 },
      },
      exports: {
        byStatus: { queued: 2, processing: 1, completed: 4, failed: 1, expired: 2 },
      },
      jobs: {
        byStatus: { healthy: 2, running: 1, stale: 1, degraded: 1, never_run: 10 },
        activeLocks: 1,
      },
    });
  });

  test.each(facetCases)('includes only the %s facet for a caller with that permission', async (permission, facet) => {
    await insertUsers([userOne]);
    await Role.create({ key: 'overviewReader', name: 'Overview reader', permissions: [permission] });
    await User.updateOne({ _id: userOne._id }, { $set: { role: 'overviewReader' } });

    const res = await request(app)
      .get('/v1/admin/overview')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(Object.keys(res.body.overview.counters)).toEqual([facet]);
  });

  test('requires authentication and at least one overview read permission', async () => {
    await request(app).get('/v1/admin/overview').expect(httpStatus.UNAUTHORIZED);

    await Role.create({ key: 'noOverviewAccess', name: 'No overview access', permissions: [] });
    await insertUsers([{ ...userOne, role: 'noOverviewAccess' }]);
    const res = await request(app)
      .get('/v1/admin/overview')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);

    expect(res.body.errorCode).toBe('PERMISSION_DENIED');
  });
});
