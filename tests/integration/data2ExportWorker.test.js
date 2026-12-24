const mongoose = require('mongoose');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, ExportJob } = require('../../src/models');
const { admin, insertUsers } = require('../fixtures/user.fixture');
const exportService = require('../../src/services/export.service');
const { registerExporter, unregisterExporter } = require('../../src/services/exports/registry');

setupTestDB();

const exportBucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'exports' });

const fileExists = async (fileId) => {
  const files = await exportBucket().find({ _id: fileId }).limit(1).toArray();
  return files.length === 1;
};

const createAuditExport = async () => {
  await insertUsers([admin]);
  return exportService.createExport({ kind: 'audit.events', format: 'csv', filters: {}, actor: admin });
};

describe('DATA-2 export worker leases and cleanup', () => {
  test('export creation dedupes on the actor-scoped idempotency key', async () => {
    await insertUsers([admin]);
    const first = await exportService.createExport({
      kind: 'audit.events',
      format: 'csv',
      filters: {},
      actor: admin,
      idempotencyKey: 'data2-export-key-1',
    });
    const second = await exportService.createExport({
      kind: 'audit.events',
      format: 'csv',
      filters: {},
      actor: admin,
      idempotencyKey: 'data2-export-key-1',
    });
    expect(second._id.toString()).toBe(first._id.toString());
    expect(await ExportJob.countDocuments({ requestedBy: admin._id, idempotencyKey: 'data2-export-key-1' })).toBe(1);
  });

  test('a stale processing lease is reclaimed and the previous GridFS file is removed', async () => {
    const job = await createAuditExport();
    await exportService.processQueued();
    const completed = await ExportJob.findById(job._id);
    expect(completed.status).toBe('completed');
    const previousFileId = completed.fileId;
    expect(await fileExists(previousFileId)).toBe(true);

    await ExportJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: 'processing',
          leaseOwner: 'crashed-worker',
          leaseExpiresAt: new Date(Date.now() - 60 * 1000),
          startedAt: new Date(Date.now() - 2 * 60 * 1000),
          finishedAt: null,
          expiresAt: null,
          attempts: 1,
        },
      }
    );

    const outcome = await exportService.processQueued();
    expect(outcome).toMatchObject({ started: 1, completed: 1, failed: 0, reclaimed: 1 });
    const reclaimed = await ExportJob.findById(job._id);
    expect(reclaimed).toMatchObject({ status: 'completed', attempts: 2, leaseOwner: null, leaseExpiresAt: null });
    expect(String(reclaimed.fileId)).not.toBe(String(previousFileId));
    expect(await fileExists(previousFileId)).toBe(false);
    expect(await fileExists(reclaimed.fileId)).toBe(true);
  });

  test('a live lease is not stolen by another worker', async () => {
    await insertUsers([admin]);
    const job = await ExportJob.create({
      kind: 'audit.events',
      format: 'csv',
      filters: {},
      requestedBy: admin._id,
      status: 'processing',
      leaseOwner: 'live-worker',
      leaseExpiresAt: new Date(Date.now() + 60 * 1000),
      startedAt: new Date(),
      attempts: 1,
    });
    const outcome = await exportService.processQueued();
    expect(outcome.started).toBe(0);
    const stored = await ExportJob.findById(job._id).lean();
    expect(stored).toMatchObject({ status: 'processing', leaseOwner: 'live-worker', attempts: 1 });
  });

  test('a file deletion failure is surfaced and preserves the completed reference for retry', async () => {
    const job = await createAuditExport();
    await exportService.processQueued();
    const completed = await ExportJob.findById(job._id);
    await ExportJob.updateOne({ _id: job._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    const deleteSpy = jest
      .spyOn(mongoose.mongo.GridFSBucket.prototype, 'delete')
      .mockRejectedValueOnce(new Error('gridfs unavailable'));
    await expect(exportService.cleanupExpired()).rejects.toThrow('Unable to delete 1 expired export file(s)');
    deleteSpy.mockRestore();

    const retained = await ExportJob.findById(job._id);
    expect(retained).toMatchObject({ status: 'completed', fileId: completed.fileId, expiredAt: null });
    expect(await fileExists(completed.fileId)).toBe(true);
    expect(await AuditEvent.countDocuments({ action: 'export.expired' })).toBe(0);

    expect(await exportService.cleanupExpired()).toBe(1);
    const expired = await ExportJob.findById(job._id);
    expect(expired).toMatchObject({ status: 'expired', fileId: null });
    expect(await fileExists(completed.fileId)).toBe(false);
    expect(await AuditEvent.countDocuments({ action: 'export.expired' })).toBe(1);
  });

  test('a failed export keeps its GridFS reference when cleanup fails, then expiration retries deletion', async () => {
    await insertUsers([admin]);
    registerExporter({
      kind: 'test.data2-failing-export',
      permission: 'exports.create',
      readPermission: 'exports.read',
      columns: ['value'],
      async *iterate() {
        yield { value: 1 };
        throw new Error('exporter failed after partial output');
      },
    });
    const deleteSpy = jest
      .spyOn(mongoose.mongo.GridFSBucket.prototype, 'delete')
      .mockRejectedValueOnce(new Error('gridfs unavailable'));
    try {
      const job = await exportService.createExport({
        kind: 'test.data2-failing-export',
        format: 'csv',
        filters: {},
        actor: admin,
      });
      const outcome = await exportService.processQueued();
      expect(outcome).toMatchObject({ started: 1, completed: 0, failed: 1 });
      deleteSpy.mockRestore();

      const failed = await ExportJob.findById(job._id);
      expect(failed.status).toBe('failed');
      expect(failed.fileId).toBeTruthy();
      expect(failed.error).toContain('file cleanup failed');

      await ExportJob.updateOne({ _id: job._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      expect(await exportService.cleanupExpired()).toBe(1);
      const expired = await ExportJob.findById(job._id);
      expect(expired).toMatchObject({ status: 'expired', fileId: null });
      expect(await fileExists(failed.fileId)).toBe(false);
    } finally {
      deleteSpy.mockRestore();
      unregisterExporter('test.data2-failing-export');
    }
  });
});
