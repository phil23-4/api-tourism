const request = require('supertest');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, DeletionBatch, Review } = require('../../src/models');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

describe('Deletion batch inspection', () => {
  const batchId = 'batch-inspection-1';
  let review;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    review = await Review.create({
      review: 'A review removed by a cascading deletion',
      rating: 4,
      user: userOne._id,
      tour: new mongoose.Types.ObjectId(),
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
});
