const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, ExportJob } = require('../../src/models');
const exportService = require('../../src/services/export.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createCsvExport = () =>
  request(app)
    .post('/v1/admin/exports')
    .set('Authorization', `Bearer ${adminAccessToken}`)
    .send({ kind: 'audit.events', format: 'csv', filters: {} });

describe('Administrative exports', () => {
  test('creates, processes, and streams an audit CSV export', async () => {
    await insertUsers([admin]);
    await AuditEvent.create({
      action: 'payment.succeeded',
      resourceType: 'payment',
      resourceId: new mongoose.Types.ObjectId(),
      actorRole: 'admin',
      metadata: { amountMinor: 1000 },
    });

    const created = await createCsvExport().expect(httpStatus.ACCEPTED);
    expect(created.body.exportJob.status).toBe('queued');

    const outcome = await exportService.processQueued();
    expect(outcome).toMatchObject({ started: 1, completed: 1, failed: 0 });

    const job = await ExportJob.findById(created.body.exportJob.id);
    expect(job.status).toBe('completed');
    expect(job.rowCount).toBeGreaterThanOrEqual(1);
    expect(job.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(job.fileId).toBeTruthy();

    const download = await request(app)
      .get(`/v1/admin/exports/${job._id}/download`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(download.headers['content-type']).toContain('text/csv');
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.text).toContain('createdAt,action,resourceType');
    expect(download.text).toContain('payment.succeeded');
    expect(await AuditEvent.countDocuments({ action: 'export.downloaded' })).toBe(1);
  });

  test('supports JSONL output', async () => {
    await insertUsers([admin]);
    const created = await request(app)
      .post('/v1/admin/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ kind: 'audit.events', format: 'jsonl', filters: {} })
      .expect(httpStatus.ACCEPTED);
    await exportService.processQueued();

    const download = await request(app)
      .get(`/v1/admin/exports/${created.body.exportJob.id}/download`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(download.headers['content-type']).toContain('application/x-ndjson');
    const first = JSON.parse(download.text.trim().split('\n')[0]);
    expect(first).toHaveProperty('action', 'export.created');
  });

  test('expires files after the retention window and denies further downloads', async () => {
    await insertUsers([admin]);
    const created = await createCsvExport().expect(httpStatus.ACCEPTED);
    await exportService.processQueued();
    const job = await ExportJob.findById(created.body.exportJob.id);
    await ExportJob.updateOne({ _id: job._id }, { $set: { expiresAt: new Date(0) } });

    expect(await exportService.cleanupExpired()).toBe(1);
    const expired = await ExportJob.findById(job._id);
    expect(expired.status).toBe('expired');
    expect(expired.fileId).toBeNull();

    const res = await request(app)
      .get(`/v1/admin/exports/${job._id}/download`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.GONE);
    expect(res.body.errorCode).toBe('EXPORT_EXPIRED');
  });

  test('rejects unknown export kinds', async () => {
    await insertUsers([admin]);
    const res = await request(app)
      .post('/v1/admin/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ kind: 'unknown.kind' })
      .expect(httpStatus.BAD_REQUEST);
    expect(res.body.errorCode).toBe('UNKNOWN_EXPORT_KIND');
  });

  test('requires the export permission', async () => {
    await insertUsers([userOne]);
    await request(app)
      .post('/v1/admin/exports')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ kind: 'audit.events' })
      .expect(httpStatus.FORBIDDEN);
  });
});
