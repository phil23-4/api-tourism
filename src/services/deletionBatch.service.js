const httpStatus = require('http-status');
const {
  Attraction,
  AuditEvent,
  DeletionBatch,
  Destination,
  Profile,
  RestoreRequest,
  Review,
  Tour,
  User,
} = require('../models');
const ApiError = require('../utils/ApiError');

const RESOURCE_MODELS = {
  user: {
    model: User,
    select:
      '_id username email role active deletedAt deletedBy deletionBatchId deletionParent deletionReason restoredAt restoredBy purgedAt createdAt updatedAt',
  },
  profile: {
    model: Profile,
    select:
      '_id user personal_info.firstName personal_info.lastName deletedAt deletedBy deletionBatchId deletionParent deletionReason restoredAt restoredBy purgedAt createdAt updatedAt',
  },
  attraction: {
    model: Attraction,
    select:
      '_id attractionName slug deletedAt deletedBy deletionBatchId deletionParent deletionReason restoredAt restoredBy purgedAt createdAt updatedAt',
  },
  tour: {
    model: Tour,
    select:
      '_id name slug deletedAt deletedBy deletionBatchId deletionParent deletionReason restoredAt restoredBy purgedAt createdAt updatedAt',
  },
  destination: {
    model: Destination,
    select:
      '_id name slug deletedAt deletedBy deletionBatchId deletionParent deletionReason restoredAt restoredBy purgedAt createdAt updatedAt',
  },
  review: {
    model: Review,
    select:
      '_id review rating user tour attraction deletedAt deletedBy deletionBatchId deletionParent deletionReason restoredAt restoredBy purgedAt createdAt updatedAt',
  },
};

const RESOURCE_TYPES = Object.keys(RESOURCE_MODELS);

const resourceState = (doc) => {
  if (doc.purgedAt) return 'purged';
  if (!doc.deletedAt && doc.restoredAt) return 'restored';
  if (doc.deletedAt) return 'deleted';
  return 'linked';
};

const summarizeResources = (resources) => {
  const byType = RESOURCE_TYPES.reduce((result, type) => ({ ...result, [type]: 0 }), {});
  const byState = { deleted: 0, restored: 0, purged: 0, linked: 0 };
  resources.forEach((resource) => {
    byType[resource.resourceType] = (byType[resource.resourceType] || 0) + 1;
    byState[resource.state] = (byState[resource.state] || 0) + 1;
  });
  return { total: resources.length, byType, byState };
};

const countResourcesByBatch = async (batchIds) => {
  const counts = Object.fromEntries(batchIds.map((batchId) => [batchId, { total: 0, byType: {} }]));
  await Promise.all(
    RESOURCE_TYPES.map(async (resourceType) => {
      const rows = await RESOURCE_MODELS[resourceType].model.aggregate([
        { $match: { deletionBatchId: { $in: batchIds } } },
        { $group: { _id: '$deletionBatchId', count: { $sum: 1 } } },
      ]);
      rows.forEach((row) => {
        if (!counts[row._id]) return;
        counts[row._id].total += row.count;
        counts[row._id].byType[resourceType] = row.count;
      });
    })
  );
  return counts;
};

const listBatches = async ({ status, rootResourceType, actorId, from, to, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (rootResourceType) filter.rootResourceType = rootResourceType;
  if (actorId) filter.actorId = actorId;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = from;
    if (to) filter.createdAt.$lt = to;
  }
  const [results, totalResults] = await Promise.all([
    DeletionBatch.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    DeletionBatch.countDocuments(filter),
  ]);
  const counts = await countResourcesByBatch(results.map((batch) => batch.batchId));
  return {
    results: results.map((batch) => ({
      ...batch,
      resourceCounts: counts[batch.batchId] || { total: 0, byType: {} },
    })),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const findBatch = async (batchId) => {
  const batch = await DeletionBatch.findOne({ batchId }).lean();
  if (!batch) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Deletion batch not found', true, '', 'DELETION_BATCH_NOT_FOUND');
  }
  return batch;
};

const loadRootResource = async (batch) => {
  const definition = RESOURCE_MODELS[batch.rootResourceType];
  if (!definition) return null;
  const root = await definition.model
    .findOne({ _id: batch.rootResourceId })
    .select(definition.select)
    .setOptions({ includeDeleted: true })
    .lean();
  return root ? { resourceType: batch.rootResourceType, state: resourceState(root), ...root } : null;
};

const loadBatchResources = async (batchId) => {
  const resourceGroups = await Promise.all(
    RESOURCE_TYPES.map(async (resourceType) => {
      const definition = RESOURCE_MODELS[resourceType];
      const docs = await definition.model
        .find({ deletionBatchId: batchId })
        .select(definition.select)
        .setOptions({ includeDeleted: true })
        .sort({ deletedAt: 1, _id: 1 })
        .lean();
      return docs.map((doc) => ({ resourceType, state: resourceState(doc), ...doc }));
    })
  );
  return resourceGroups.flat();
};

const getBatch = async (batchId) => {
  const batch = await findBatch(batchId);
  const [resources, rootResource, auditEvents, auditCount, restoreRequests] = await Promise.all([
    loadBatchResources(batchId),
    loadRootResource(batch),
    AuditEvent.find({ batchId }).sort({ createdAt: 1 }).limit(500).lean(),
    AuditEvent.countDocuments({ batchId }),
    RestoreRequest.find({ deletionBatchId: batchId }).sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
  ]);
  return {
    batch,
    rootResource,
    resources,
    summary: summarizeResources(resources),
    auditEvents,
    auditEventCount: auditCount,
    restoreRequests,
  };
};

module.exports = {
  RESOURCE_TYPES,
  listBatches,
  getBatch,
};
