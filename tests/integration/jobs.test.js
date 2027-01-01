const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { JobHeartbeat, JobLock } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Job heartbeat and lock inspection', () => {
  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    const now = Date.now();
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
    await JobLock.create([{ key: 'exports:process', owner: 'worker-1', expiresAt: new Date(now + 10 * 60 * 1000) }]);
  });

  test('reports heartbeat health, known jobs without runs, and lock state', async () => {
    const res = await request(app)
      .get('/v1/admin/jobs')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const byName = Object.fromEntries(res.body.jobs.map((job) => [job.name, job]));
    expect(byName['notifications:send']).toMatchObject({ status: 'healthy', expectedIntervalSeconds: 60 });
    expect(byName['operations:process']).toMatchObject({ status: 'degraded', lastError: 'worker failure' });
    expect(byName['reconcile-soft-deletes']).toMatchObject({ status: 'stale', overdue: true });
    expect(byName['exports:process']).toMatchObject({
      status: 'running',
      lock: { owner: 'worker-1', active: true },
    });
    expect(byName['notifications:schedule']).toMatchObject({ status: 'never_run' });
    expect(byName['expire-booking-holds']).toMatchObject({
      status: 'never_run',
      expectedIntervalSeconds: 60,
    });
    expect(byName['unknown:job']).toMatchObject({ status: 'healthy' });
    expect(res.body.summary).toMatchObject({
      healthy: 2,
      running: 1,
      degraded: 1,
      stale: 1,
      never_run: 10,
    });
    expect(res.body.locks).toHaveLength(1);
    expect(res.body.locks[0]).toMatchObject({ key: 'exports:process', active: true });
  });

  test('filters by derived status and returns one job', async () => {
    const stale = await request(app)
      .get('/v1/admin/jobs')
      .query({ status: 'stale' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(stale.body.jobs.map((job) => job.name)).toEqual(['reconcile-soft-deletes']);

    const detail = await request(app)
      .get('/v1/admin/jobs/notifications:send')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(detail.body.job).toMatchObject({ name: 'notifications:send', status: 'healthy' });
    expect(detail.body.locks).toEqual([]);
  });

  test('requires permission and returns 404 for an unknown job', async () => {
    await request(app)
      .get('/v1/admin/jobs')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    const missing = await request(app)
      .get('/v1/admin/jobs/does-not-exist')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('JOB_NOT_FOUND');
  });
});
