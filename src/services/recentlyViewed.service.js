const { RecentlyViewed } = require('../models');
const discoveryService = require('./discovery.service');

const MAX_RECENTLY_VIEWED_PER_USER = 200;

const viewedView = (doc, target) => ({
  id: String(doc._id),
  targetType: doc.targetType,
  targetId: String(doc.targetId),
  viewedAt: doc.viewedAt,
  target,
});

const trimHistory = async (userId) => {
  const total = await RecentlyViewed.countDocuments({ user: userId });
  if (total <= MAX_RECENTLY_VIEWED_PER_USER) return;
  const stale = await RecentlyViewed.find({ user: userId })
    .sort({ viewedAt: -1, _id: -1 })
    .skip(MAX_RECENTLY_VIEWED_PER_USER)
    .select('_id')
    .lean();
  if (stale.length) {
    await RecentlyViewed.deleteMany({ _id: { $in: stale.map((entry) => entry._id) } });
  }
};

const listRecentlyViewed = async ({ userId, type, limit = 20 } = {}) => {
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
  const filter = { user: { $eq: userId } };
  if (type) filter.targetType = { $eq: type };
  const docs = await RecentlyViewed.find(filter).sort({ viewedAt: -1, _id: -1 }).limit(safeLimit).lean();
  const targets = await discoveryService.getTargetMap(docs);
  const results = docs
    .map((doc) => {
      const target = targets.get(discoveryService.targetKey(doc.targetType, doc.targetId));
      return target ? viewedView(doc, target) : null;
    })
    .filter(Boolean);
  return { results };
};

const recordView = async ({ userId, targetType, targetId } = {}) => {
  const target = await discoveryService.getTargetSummaryOrThrow(targetType, targetId);
  const doc = await RecentlyViewed.findOneAndUpdate(
    {
      user: { $eq: userId },
      targetType: { $eq: targetType },
      targetId: { $eq: targetId },
    },
    { $set: { viewedAt: new Date() } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean();
  await trimHistory(userId);
  return { viewed: viewedView(doc, target) };
};

const clearRecentlyViewed = async ({ userId } = {}) => {
  await RecentlyViewed.deleteMany({ user: userId });
};

const removeRecentlyViewed = async ({ userId, targetType, targetId } = {}) => {
  await RecentlyViewed.deleteOne({ user: userId, targetType, targetId });
};

module.exports = {
  MAX_RECENTLY_VIEWED_PER_USER,
  listRecentlyViewed,
  recordView,
  clearRecentlyViewed,
  removeRecentlyViewed,
};
