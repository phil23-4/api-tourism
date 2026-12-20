const httpStatus = require('http-status');
const config = require('../config/config');
const { Attraction, Destination, MediaAsset, MediaReference, Profile, Tour } = require('../models');
const ApiError = require('../utils/ApiError');
const uploadService = require('./upload.service');
const auditService = require('./audit.service');

const RESOURCE_CONFIG = {
  tour: { model: Tour, fields: { mainImage: 'single', images: 'array' } },
  attraction: { model: Attraction, fields: { mainImage: 'single', images: 'array' } },
  destination: { model: Destination, fields: { cover: 'single' } },
  profile: { model: Profile, fields: { photo: 'single' } },
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizeTags = (tags = []) => [...new Set(tags.map((tag) => String(tag).trim()).filter(Boolean))];

const assetStatus = (asset, referenceCount) => {
  if (asset.deletedAt) return 'deleted';
  return referenceCount > 0 ? 'active' : 'orphaned';
};

const toAssetView = (asset, referenceCount) => ({
  ...asset,
  id: asset._id ? String(asset._id) : asset.id,
  referenceCount,
  status: assetStatus(asset, referenceCount),
});

const getReferenceCount = (assetId) => MediaReference.countDocuments({ asset: assetId });

const refreshOrphanState = async (assetIds) => {
  const uniqueIds = [...new Set(assetIds.map(String))];
  await uniqueIds.reduce(async (promise, assetId) => {
    await promise;
    const count = await getReferenceCount(assetId);
    if (count === 0) {
      await MediaAsset.updateOne({ _id: assetId, deletedAt: null, orphanedAt: null }, { $set: { orphanedAt: new Date() } });
    } else {
      await MediaAsset.updateOne({ _id: assetId, deletedAt: null }, { $set: { orphanedAt: null } });
    }
  }, Promise.resolve());
};

const listAssets = async ({ folder, tag, status, search, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const match = {};
  if (folder) match.folder = folder;
  if (tag) match.tags = tag;
  if (search) {
    // eslint-disable-next-line security/detect-non-literal-regexp
    const expression = new RegExp(escapeRegex(search), 'i');
    match.$or = [{ publicId: expression }, { originalName: expression }, { altText: expression }];
  }
  if (status === 'deleted') match.deletedAt = { $ne: null };
  else match.deletedAt = null;
  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: MediaReference.collection.name,
        localField: '_id',
        foreignField: 'asset',
        as: 'references',
      },
    },
    {
      $addFields: {
        referenceCount: { $size: '$references' },
        status: {
          $switch: {
            branches: [
              { case: { $ne: ['$deletedAt', null] }, then: 'deleted' },
              { case: { $gt: [{ $size: '$references' }, 0] }, then: 'active' },
            ],
            default: 'orphaned',
          },
        },
      },
    },
    ...(status && status !== 'deleted' ? [{ $match: { status } }] : []),
    {
      $facet: {
        results: [
          { $sort: { createdAt: -1 } },
          { $skip: (safePage - 1) * safeLimit },
          { $limit: safeLimit },
          { $project: { references: 0 } },
        ],
        total: [{ $count: 'count' }],
      },
    },
  ];
  const [facet] = await MediaAsset.aggregate(pipeline);
  const totalResults = facet && facet.total.length ? facet.total[0].count : 0;
  return {
    results: (facet ? facet.results : []).map((asset) => ({ ...asset, id: String(asset._id) })),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getAsset = async (assetId) => {
  const asset = await MediaAsset.findById(assetId).lean();
  if (!asset) throw new ApiError(httpStatus.NOT_FOUND, 'Media asset not found', true, '', 'MEDIA_ASSET_NOT_FOUND');
  const references = await MediaReference.find({ asset: asset._id })
    .sort({ createdAt: 1 })
    .populate('createdBy', 'username email role');
  return { ...toAssetView(asset, references.length), references };
};

const uploadAsset = async ({ file, actor, altText = null, tags = [], requestId = null }) => {
  if (!file || !file.buffer) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Image file is required', true, '', 'MEDIA_FILE_REQUIRED');
  }
  const folder = 'tourism/media';
  const uploaded = await uploadService.uploadBuffer(file, { folder });
  let asset;
  try {
    asset = await MediaAsset.create({
      publicId: uploaded.publicId,
      url: uploaded.path || uploaded.url,
      format: uploaded.format || null,
      width: uploaded.width || null,
      height: uploaded.height || null,
      bytes: uploaded.bytes || null,
      folder,
      originalName: file.originalname || null,
      altText: altText || null,
      tags: normalizeTags(tags),
      uploadedBy: actor ? actor._id || actor.id : null,
      orphanedAt: new Date(),
    });
  } catch (error) {
    await uploadService.cleanupUploads([uploaded]);
    throw error;
  }
  await auditService.recordAuditSafe({
    action: 'media.uploaded',
    resourceType: 'media_asset',
    resourceId: asset._id,
    actor,
    requestId,
    metadata: { publicId: asset.publicId, folder },
  });
  return toAssetView(asset.toObject(), 0);
};

const updateAsset = async ({ assetId, updates = {}, actor, requestId = null }) => {
  const asset = await MediaAsset.findOneAndUpdate(
    { _id: assetId, deletedAt: null },
    {
      $set: {
        ...(updates.altText !== undefined ? { altText: updates.altText } : {}),
        ...(updates.tags !== undefined ? { tags: normalizeTags(updates.tags) } : {}),
      },
    },
    { returnDocument: 'after' }
  );
  if (!asset) throw new ApiError(httpStatus.NOT_FOUND, 'Media asset not found', true, '', 'MEDIA_ASSET_NOT_FOUND');
  await auditService.recordAuditSafe({
    action: 'media.updated',
    resourceType: 'media_asset',
    resourceId: asset._id,
    actor,
    requestId,
    metadata: { changed: Object.keys(updates) },
  });
  return getAsset(asset._id);
};

const attachAsset = async ({ assetId, resourceType, resourceId, field, actor, requestId = null }) => {
  const definition = RESOURCE_CONFIG[resourceType];
  if (!definition || !definition.fields[field]) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Unsupported media target field', true, '', 'MEDIA_TARGET_INVALID');
  }
  const asset = await MediaAsset.findOne({ _id: assetId, deletedAt: null });
  if (!asset) throw new ApiError(httpStatus.NOT_FOUND, 'Media asset not found', true, '', 'MEDIA_ASSET_NOT_FOUND');
  const target = await definition.model.findById(resourceId).lean();
  if (!target) throw new ApiError(httpStatus.NOT_FOUND, 'Media target not found', true, '', 'MEDIA_TARGET_NOT_FOUND');
  const existing = await MediaReference.findOne({
    asset: asset._id,
    resourceType,
    resourceId,
    field,
  });
  if (existing) {
    await MediaAsset.updateOne({ _id: asset._id }, { $set: { orphanedAt: null } });
    return { asset: toAssetView(asset.toObject(), await getReferenceCount(asset._id)), reference: existing };
  }

  const fieldType = definition.fields[field];
  const previous = target[field];
  const current = Array.isArray(previous) ? previous : [];
  const embedded = { url: asset.url, publicId: asset.publicId };
  const needsUpdate =
    fieldType === 'single'
      ? !previous || previous.publicId !== asset.publicId
      : !current.some((entry) => entry.publicId === asset.publicId);
  if (needsUpdate) {
    const update = fieldType === 'single' ? { $set: { [field]: embedded } } : { $push: { [field]: embedded } };
    await definition.model.updateOne({ _id: target._id }, update);
  }

  let reference;
  try {
    reference = await MediaReference.findOneAndUpdate(
      { asset: asset._id, resourceType, resourceId, field },
      {
        $setOnInsert: {
          createdBy: actor ? actor._id || actor.id : null,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (needsUpdate) {
      if (fieldType === 'single') {
        if (previous) {
          await definition.model.updateOne({ _id: target._id }, { $set: { [field]: previous } });
        } else {
          await definition.model.updateOne({ _id: target._id }, { $unset: { [field]: 1 } });
        }
      } else {
        await definition.model.updateOne({ _id: target._id }, { $pull: { [field]: { publicId: asset.publicId } } });
      }
    }
    throw error;
  }

  const previousAssetId = previous && previous.publicId && previous.publicId !== asset.publicId ? previous.publicId : null;
  await MediaAsset.updateOne({ _id: asset._id }, { $set: { orphanedAt: null } });
  if (fieldType === 'single' && previousAssetId) {
    const oldRefs = await MediaReference.find({
      resourceType,
      resourceId,
      field,
      asset: { $ne: asset._id },
    }).select('asset');
    if (oldRefs.length) {
      await MediaReference.deleteMany({
        _id: { $in: oldRefs.map((entry) => entry._id) },
      });
      await refreshOrphanState(oldRefs.map((entry) => entry.asset));
    }
  }
  await auditService.recordAuditSafe({
    action: 'media.attached',
    resourceType: 'media_asset',
    resourceId: asset._id,
    actor,
    requestId,
    metadata: { resourceType, resourceId, field },
  });
  return {
    asset: toAssetView(asset.toObject(), await getReferenceCount(asset._id)),
    reference,
  };
};

const detachAsset = async ({ assetId, referenceId, actor, requestId = null }) => {
  const reference = await MediaReference.findOne({ _id: referenceId, asset: assetId });
  if (!reference) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Media reference not found', true, '', 'MEDIA_REFERENCE_NOT_FOUND');
  }
  const asset = await MediaAsset.findById(assetId);
  const definition = RESOURCE_CONFIG[reference.resourceType];
  if (asset && definition && definition.fields[reference.field]) {
    const target = await definition.model.findById(reference.resourceId).lean();
    if (target) {
      if (definition.fields[reference.field] === 'single') {
        if (target[reference.field] && target[reference.field].publicId === asset.publicId) {
          await definition.model.updateOne({ _id: target._id }, { $unset: { [reference.field]: 1 } });
        }
      } else {
        await definition.model.updateOne(
          { _id: target._id },
          { $pull: { [reference.field]: { publicId: asset.publicId } } }
        );
      }
    }
  }
  await reference.deleteOne();
  if (asset) await refreshOrphanState([asset._id]);
  await auditService.recordAuditSafe({
    action: 'media.detached',
    resourceType: 'media_asset',
    resourceId: assetId,
    actor,
    requestId,
    metadata: {
      resourceType: reference.resourceType,
      resourceId: String(reference.resourceId),
      field: reference.field,
    },
  });
  if (!asset) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Media asset not found', true, '', 'MEDIA_ASSET_NOT_FOUND');
  }
  return getAsset(asset._id);
};

const deleteAsset = async ({ assetId, actor, requestId = null, cleanup = false }) => {
  const asset = await MediaAsset.findOne({ _id: assetId, deletedAt: null });
  if (!asset) throw new ApiError(httpStatus.NOT_FOUND, 'Media asset not found', true, '', 'MEDIA_ASSET_NOT_FOUND');
  if (await getReferenceCount(asset._id)) {
    throw new ApiError(httpStatus.CONFLICT, 'Media asset is still referenced', true, '', 'MEDIA_ASSET_IN_USE');
  }
  await uploadService.destroyAsset(asset.publicId);
  asset.deletedAt = new Date();
  await asset.save();
  await auditService.recordAuditSafe({
    action: 'media.deleted',
    resourceType: 'media_asset',
    resourceId: asset._id,
    actor,
    requestId,
    metadata: { publicId: asset.publicId, cleanup },
  });
  return toAssetView(asset.toObject(), 0);
};

const cleanupOrphans = async ({ dryRun = true, actor, requestId = null, now = new Date() } = {}) => {
  const graceHours = config.media.orphanGraceHours;
  const cutoff = new Date(now.getTime() - graceHours * 60 * 60 * 1000);
  const referencedIds = await MediaReference.distinct('asset');
  const candidates = await MediaAsset.find({
    deletedAt: null,
    orphanedAt: { $ne: null, $lte: cutoff },
    _id: { $nin: referencedIds },
  }).sort({ orphanedAt: 1 });
  const views = candidates.map((asset) => toAssetView(asset.toObject(), 0));
  if (dryRun) {
    return { dryRun: true, graceHours, scanned: candidates.length, candidates: views, deletedCount: 0, failures: [] };
  }
  let deletedCount = 0;
  const failures = [];
  await candidates.reduce(async (promise, asset) => {
    await promise;
    if (await getReferenceCount(asset._id)) return;
    try {
      await deleteAsset({ assetId: asset._id, actor, requestId, cleanup: true });
      deletedCount += 1;
    } catch (error) {
      failures.push({ assetId: asset._id, publicId: asset.publicId, error: error.message });
    }
  }, Promise.resolve());
  return { dryRun: false, graceHours, scanned: candidates.length, candidates: views, deletedCount, failures };
};

module.exports = {
  RESOURCE_CONFIG,
  listAssets,
  getAsset,
  uploadAsset,
  updateAsset,
  attachAsset,
  detachAsset,
  deleteAsset,
  cleanupOrphans,
};
