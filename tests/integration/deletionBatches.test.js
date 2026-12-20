const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { ApprovalRequest, AuditEvent, BulkOperation, DeletionBatch, Review, Tour } = require('../../src/models');
const bulkOperationService = require('../../src/services/bulkOperation.service');
const { insertUsers, admin, adminTwo, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, adminTwoAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Deletion batch inspection', () => {
  const batchId = 'batch-inspection-1';
  let review;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    const tour = await Tour.create({
      name: 'Deletion Batch Tour',
      duration: 2,
      maxGroupSize: 5,
      difficulty: 'easy',
      price: 100,
      description: 'A tour used to anchor deletion batch reviews.',
      startDates: [new Date('2026-03-01')],
      currency: 'USD',
    });
    review = await Review.create({
      review: 'A review removed by a cascading deletion',
      rating: 4,
      user: userOne._id,
      tour: tour._id,
      deletionBatchId: batchId,
      deletedAt: new Date(),
      deletionReason: 'Owner request',
    });
    await DeletionBatch.create({
      batchId,
      rootResourceType: 'review',
      rootResourceId: review._id,
      status: 'completed',
      actorId: admin._id,
      actorRole: 'admin',
      reason: 'Owner request',
      completedAt: new Date(),
    });
    await AuditEvent.create({
      action: 'content.deleted',
      resourceType: 'review',
      resourceId: review._id,
      actorId: admin._id,
      actorRole: 'admin',
      batchId,
      reason: 'Owner request',
    });
  });

  test('lists batches with resource counts and filters', async () => {
    await DeletionBatch.create({
      batchId: 'batch-failed-2',
      rootResourceType: 'tour',
      rootResourceId: new mongoose.Types.ObjectId(),
      status: 'failed',
      error: 'Cascade failed',
    });

    const res = await request(app)
      .get('/v1/admin/deletion-batches')
      .query({ status: 'completed', rootResourceType: 'review', actorId: admin._id.toHexString() })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.batches.totalResults).toBe(1);
    expect(res.body.batches.results[0]).toMatchObject({
      batchId,
      resourceCounts: { total: 1, byType: { review: 1 } },
    });
    expect(res.body.batches.results).toHaveLength(1);
  });

  test('returns the batch as a unit with resources, audit events, and root metadata', async () => {
    const res = await request(app)
      .get(`/v1/admin/deletion-batches/${batchId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.batch).toMatchObject({
      batchId,
      rootResourceType: 'review',
      status: 'completed',
      actorRole: 'admin',
    });
    expect(res.body.summary).toMatchObject({
      total: 1,
      byType: { review: 1 },
      byState: { deleted: 1 },
    });
    expect(res.body.resources[0]).toMatchObject({
      resourceType: 'review',
      state: 'deleted',
      review: review.review,
    });
    expect(res.body.rootResource).toMatchObject({ resourceType: 'review', state: 'deleted' });
    expect(res.body.auditEvents).toHaveLength(1);
    expect(res.body.auditEventCount).toBe(1);
    expect(res.body.restoreRequests).toEqual([]);
  });

  test('requires permission and returns 404 for an unknown batch', async () => {
    await request(app)
      .get('/v1/admin/deletion-batches')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    const missing = await request(app)
      .get('/v1/admin/deletion-batches/missing-batch')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('DELETION_BATCH_NOT_FOUND');
  });

  test('restores a batch only after a second administrator approves it', async () => {
    await insertUsers([adminTwo]);
    const started = await request(app)
      .post(`/v1/admin/deletion-batches/${batchId}/restore`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Owner appealed the deletion' })
      .expect(httpStatus.ACCEPTED);
    expect(started.body.operation.status).toBe('awaiting_approval');

    const approval = await ApprovalRequest.findOne({ operation: started.body.operation.id });
    await request(app)
      .post(`/v1/admin/approvals/${approval._id}/approve`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({})
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .post(`/v1/admin/approvals/${approval._id}/approve`)
      .set('Authorization', `Bearer ${adminTwoAccessToken}`)
      .send({ reason: 'Appeal verified' })
      .expect(httpStatus.OK);

    await bulkOperationService.processQueued();
    const operation = await BulkOperation.findById(started.body.operation.id);
    expect(operation.status).toBe('completed');
    const restored = await Review.findById(review._id);
    expect(restored).not.toBeNull();
    expect(restored.deletedAt).toBeNull();
    expect(await AuditEvent.countDocuments({ action: 'deletion_batch.restored' })).toBe(1);

    const detail = await request(app)
      .get(`/v1/admin/deletion-batches/${batchId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(detail.body.summary.byState.restored).toBe(1);
  });

  test('purges a batch only after retention and approval', async () => {
    await insertUsers([adminTwo]);
    const tour = await Tour.create({
      name: 'Expired Deletion Tour',
      duration: 2,
      maxGroupSize: 5,
      difficulty: 'easy',
      price: 100,
      description: 'A tour for an expired deletion batch.',
      startDates: [new Date('2026-03-01')],
      currency: 'USD',
    });
    const purgeBatchId = 'batch-purge-expired';
    const oldReview = await Review.create({
      review: 'Old review pending permanent deletion',
      rating: 3,
      user: userOne._id,
      tour: tour._id,
      deletionBatchId: purgeBatchId,
      deletedAt: new Date(Date.now() - (config.softDelete.retentionDays + 1) * 24 * 60 * 60 * 1000),
    });
    await DeletionBatch.create({
      batchId: purgeBatchId,
      rootResourceType: 'review',
      rootResourceId: oldReview._id,
      status: 'completed',
    });

    const started = await request(app)
      .post(`/v1/admin/deletion-batches/${purgeBatchId}/purge`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Retention period elapsed' })
      .expect(httpStatus.ACCEPTED);
    const approval = await ApprovalRequest.findOne({ operation: started.body.operation.id });
    await request(app)
      .post(`/v1/admin/approvals/${approval._id}/approve`)
      .set('Authorization', `Bearer ${adminTwoAccessToken}`)
      .send({})
      .expect(httpStatus.OK);
    await bulkOperationService.processQueued();

    expect(await BulkOperation.findById(started.body.operation.id)).toMatchObject({ status: 'completed' });
    expect(await Review.findById(oldReview._id)).toBeNull();
    expect(await AuditEvent.countDocuments({ action: 'deletion_batch.purged' })).toBe(1);
  });
});
