const request = require('supertest');
const httpStatus = require('http-status');
const Joi = require('joi');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { ApprovalRequest, AuditEvent, BulkOperation, BulkOperationItem, Role } = require('../../src/models');
const bulkOperationService = require('../../src/services/bulkOperation.service');
const approvalService = require('../../src/services/approval.service');
const { registerAction, unregisterAction } = require('../../src/services/operations/actionRegistry');
const { insertUsers, admin, adminTwo, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, adminTwoAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const failing = new Set();

const registerTestActions = () => {
  registerAction({
    key: 'test.complete',
    resourceType: 'test_record',
    selectionSchema: Joi.object({
      ids: Joi.array().items(Joi.string().min(1)).min(1).required(),
    }),
    resolveItems: async ({ selection }) => selection.ids.map((resourceId) => ({ resourceId })),
    executeItem: async ({ item }) => {
      if (failing.has(item.resourceId)) throw new Error('Simulated failure');
      return { handled: item.resourceId };
    },
  });
  registerAction({
    key: 'test.approval',
    resourceType: 'test_record',
    requiresApproval: true,
    requiredApprovals: 1,
    selectionSchema: Joi.object({
      ids: Joi.array().items(Joi.string().min(1)).min(1).required(),
    }),
    resolveItems: async ({ selection }) => selection.ids.map((resourceId) => ({ resourceId })),
    executeItem: async ({ item }) => ({ handled: item.resourceId }),
  });
};

const start = (body, token = adminAccessToken) =>
  request(app).post('/v1/admin/bulk-operations').set('Authorization', `Bearer ${token}`).send(body);

describe('Administrative bulk operations', () => {
  beforeEach(() => {
    failing.clear();
    registerTestActions();
  });

  afterEach(() => {
    unregisterAction('test.complete');
    unregisterAction('test.approval');
  });

  test('creates, runs, and records per-item results', async () => {
    await insertUsers([admin]);

    const created = await start({ action: 'test.complete', selection: { ids: ['one', 'two'] } }).expect(httpStatus.ACCEPTED);
    expect(created.body.operation.status).toBe('queued');
    expect(created.body.operation.totalItems).toBe(2);

    const outcome = await bulkOperationService.processQueued();
    expect(outcome).toMatchObject({ started: 1, completed: 1, failed: 0 });

    const res = await request(app)
      .get(`/v1/admin/bulk-operations/${created.body.operation.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.operation.status).toBe('completed');
    expect(res.body.operation).toMatchObject({
      totalItems: 2,
      processedItems: 2,
      succeededItems: 2,
      failedItems: 0,
      skippedItems: 0,
    });
    expect(res.body.items.map((item) => item.status)).toEqual(['succeeded', 'succeeded']);
    expect(await AuditEvent.countDocuments({ action: 'bulk_operation.completed' })).toBe(1);
  });

  test('dry-run resolves targets without persisting an operation', async () => {
    await insertUsers([admin]);

    const res = await start({
      action: 'test.complete',
      selection: { ids: ['one', 'two'] },
      dryRun: true,
    }).expect(httpStatus.OK);
    expect(res.body.preview).toMatchObject({ preview: true, itemCount: 2, requiresApproval: false });
    expect(await BulkOperation.countDocuments()).toBe(0);
    expect(await BulkOperationItem.countDocuments()).toBe(0);
  });

  test('rejects unknown actions and invalid action-specific selections', async () => {
    await insertUsers([admin]);

    const unknown = await start({ action: 'missing.action', selection: {} }).expect(httpStatus.BAD_REQUEST);
    expect(unknown.body.errorCode).toBe('UNKNOWN_BULK_ACTION');

    const invalid = await start({ action: 'test.complete', selection: {} }).expect(httpStatus.BAD_REQUEST);
    expect(invalid.body.errorCode).toBe('INVALID_BULK_SELECTION');
  });

  test('approval-gated operations require a different administrator', async () => {
    await insertUsers([admin, adminTwo]);

    const created = await start({ action: 'test.approval', selection: { ids: ['one'] } }).expect(httpStatus.ACCEPTED);
    expect(created.body.operation.status).toBe('awaiting_approval');
    const operationId = created.body.operation.id;
    const approval = await ApprovalRequest.findOne({ operation: operationId });
    expect(approval.status).toBe('pending');

    const selfApproval = await request(app)
      .post(`/v1/admin/approvals/${approval._id}/approve`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({})
      .expect(httpStatus.FORBIDDEN);
    expect(selfApproval.body.errorCode).toBe('FOUR_EYES_REQUIRED');
    expect((await BulkOperation.findById(operationId)).status).toBe('awaiting_approval');

    const approved = await request(app)
      .post(`/v1/admin/approvals/${approval._id}/approve`)
      .set('Authorization', `Bearer ${adminTwoAccessToken}`)
      .send({})
      .expect(httpStatus.OK);
    expect(approved.body.approval.status).toBe('approved');
    expect((await BulkOperation.findById(operationId)).status).toBe('queued');

    await bulkOperationService.processQueued();
    expect((await BulkOperation.findById(operationId)).status).toBe('completed');
    expect(await AuditEvent.countDocuments({ action: 'approval.approved' })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'approval.requested' })).toBe(1);
  });

  test('rejecting an approval rejects the linked operation', async () => {
    await insertUsers([admin, adminTwo]);
    const created = await start({ action: 'test.approval', selection: { ids: ['one'] } }).expect(httpStatus.ACCEPTED);
    const approval = await ApprovalRequest.findOne({ operation: created.body.operation.id });

    await request(app)
      .post(`/v1/admin/approvals/${approval._id}/reject`)
      .set('Authorization', `Bearer ${adminTwoAccessToken}`)
      .send({ reason: 'Not justified' })
      .expect(httpStatus.OK);

    expect((await ApprovalRequest.findById(approval._id)).status).toBe('rejected');
    expect((await BulkOperation.findById(created.body.operation.id)).status).toBe('rejected');
    expect(await BulkOperationItem.countDocuments({ bulkOperation: created.body.operation.id, status: 'skipped' })).toBe(1);
  });

  test('expires stale approvals and their waiting operations', async () => {
    await insertUsers([admin]);
    const created = await start({ action: 'test.approval', selection: { ids: ['one'] } }).expect(httpStatus.ACCEPTED);
    await ApprovalRequest.updateOne({ operation: created.body.operation.id }, { $set: { expiresAt: new Date(0) } });

    expect(await approvalService.expirePending()).toBe(1);
    expect((await BulkOperation.findById(created.body.operation.id)).status).toBe('expired');
    expect(await AuditEvent.countDocuments({ action: 'approval.expired' })).toBe(1);
    expect(await BulkOperationItem.countDocuments({ bulkOperation: created.body.operation.id, status: 'skipped' })).toBe(1);
  });

  test('records partial failure and retries only failed items', async () => {
    await insertUsers([admin]);
    failing.add('bad');

    const created = await start({ action: 'test.complete', selection: { ids: ['good', 'bad'] } }).expect(
      httpStatus.ACCEPTED
    );
    await bulkOperationService.processQueued();

    let operation = await BulkOperation.findById(created.body.operation.id);
    expect(operation.status).toBe('partially_failed');
    expect(operation.succeededItems).toBe(1);
    expect(operation.failedItems).toBe(1);
    const bad = await BulkOperationItem.findOne({
      bulkOperation: operation._id,
      resourceId: 'bad',
    });
    expect(bad.error).toBe('Simulated failure');

    failing.clear();
    await request(app)
      .post(`/v1/admin/bulk-operations/${operation._id}/retry`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({})
      .expect(httpStatus.ACCEPTED);
    await bulkOperationService.processQueued();

    operation = await BulkOperation.findById(created.body.operation.id);
    expect(operation.status).toBe('completed');
    expect(operation.succeededItems).toBe(2);
    expect(operation.failedItems).toBe(0);
    expect((await BulkOperationItem.findById(bad._id)).attempts).toBe(2);
  });

  test('cancels a queued operation and skips its pending items', async () => {
    await insertUsers([admin]);
    const created = await start({ action: 'test.complete', selection: { ids: ['one'] } }).expect(httpStatus.ACCEPTED);

    const cancelled = await request(app)
      .post(`/v1/admin/bulk-operations/${created.body.operation.id}/cancel`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'No longer needed' })
      .expect(httpStatus.ACCEPTED);
    expect(cancelled.body.operation.status).toBe('cancelled');
    expect(await BulkOperationItem.countDocuments({ status: 'skipped' })).toBe(1);

    await bulkOperationService.processQueued();
    expect((await BulkOperation.findById(created.body.operation.id)).status).toBe('cancelled');
  });

  test('requires the granular permission to create operations', async () => {
    await insertUsers([userOne]);
    const res = await start({ action: 'test.complete', selection: { ids: ['one'] } }, userOneAccessToken).expect(
      httpStatus.FORBIDDEN
    );
    expect(res.body.errorCode).toBe('PERMISSION_DENIED');
  });

  test('catalogues registered actions with descriptors and filters by action permission', async () => {
    await Role.create({ key: 'operationsViewer', name: 'Operations viewer', permissions: ['operations.read'] });
    await insertUsers([admin, { ...userOne, role: 'operationsViewer' }]);
    registerAction({
      key: 'test.restricted',
      label: 'Restricted test action',
      description: 'Only operators allowed to cancel operations may see this action.',
      resourceType: 'test_record',
      permission: 'operations.cancel',
      requiresApproval: ({ itemCount }) => itemCount > 1,
      requiredApprovals: 2,
      approvalTtlHours: 12,
      maxItems: 5,
      selectionSchema: Joi.object({
        ids: Joi.array().items(Joi.string().min(1)).min(1).required(),
      }),
      optionsSchema: Joi.object({ notify: Joi.boolean().default(false) }),
      resolveItems: async ({ selection }) => selection.ids.map((resourceId) => ({ resourceId })),
      executeItem: async ({ item }) => ({ handled: item.resourceId }),
    });

    try {
      const all = await request(app)
        .get('/v1/admin/bulk-operations/actions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.OK);
      expect(all.headers['cache-control']).toBe('private, no-store');
      const byKey = Object.fromEntries(all.body.actions.map((action) => [action.key, action]));
      const actionKeys = all.body.actions.map((action) => action.key);
      expect(actionKeys).toEqual([...actionKeys].sort());

      expect(byKey['deletion_batches.restore']).toMatchObject({
        label: 'Restore deletion batch',
        resourceType: 'deletion_batch',
        permissions: ['deletionBatches.manage'],
        requiresApproval: true,
        supportsDryRun: true,
      });
      expect(byKey['test.restricted']).toMatchObject({
        label: 'Restricted test action',
        description: 'Only operators allowed to cancel operations may see this action.',
        permissions: ['operations.cancel'],
        requiresApproval: 'conditional',
        requiredApprovals: 2,
        approvalTtlHours: 12,
        maxItems: 5,
        supportsDryRun: true,
        selectionSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['ids'],
          properties: {
            ids: {
              type: 'array',
              minItems: 1,
              items: { type: 'string', minLength: 1 },
            },
          },
        },
        optionsSchema: {
          type: 'object',
          additionalProperties: false,
          properties: { notify: { type: 'boolean', default: false } },
        },
      });
      expect(byKey['test.complete']).toMatchObject({
        permissions: [],
        requiresApproval: false,
        selectionSchema: {
          type: 'object',
          properties: {
            ids: {
              type: 'array',
              items: { type: 'string', minLength: 1 },
            },
          },
        },
      });

      const visible = await request(app)
        .get('/v1/admin/bulk-operations/actions')
        .set('Authorization', `Bearer ${userOneAccessToken}`)
        .expect(httpStatus.OK);
      const visibleKeys = visible.body.actions.map((action) => action.key);
      expect(visibleKeys).toEqual(expect.arrayContaining(['test.complete', 'test.approval']));
      expect(visibleKeys).not.toContain('test.restricted');
      expect(visibleKeys).not.toContain('deletion_batches.restore');
      expect(visible.body.actions.every((action) => action.permissions.length === 0)).toBe(true);
    } finally {
      unregisterAction('test.restricted');
    }
  });

  test('requires the operations read permission to view the action catalogue', async () => {
    await insertUsers([userOne]);
    const res = await request(app)
      .get('/v1/admin/bulk-operations/actions')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    expect(res.body.errorCode).toBe('PERMISSION_DENIED');
  });
});
