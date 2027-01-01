const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const { Favourite } = require('../models');
const discoveryService = require('./discovery.service');

const MAX_FAVOURITES_PER_USER = 500;

const safePagination = (page, limit, defaultLimit = 20, maxLimit = 100) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(maxLimit, Math.max(1, Number(limit) || defaultLimit));
  return { safePage, safeLimit };
};

const favouriteView = (doc, target) => ({
  id: String(doc._id),
  targetType: doc.targetType,
  targetId: String(doc.targetId),
  createdAt: doc.createdAt,
  target,
});

const listFavourites = async ({ userId, type, page = 1, limit = 20 } = {}) => {
  const { safePage, safeLimit } = safePagination(page, limit);
  const filter = { user: { $eq: userId } };
  if (type) filter.targetType = { $eq: type };
  const [totalResults, docs] = await Promise.all([
    Favourite.countDocuments(filter),
    Favourite.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
  ]);
  const targets = await discoveryService.getTargetMap(docs);
  const results = docs
    .map((doc) => {
      const target = targets.get(discoveryService.targetKey(doc.targetType, doc.targetId));
      return target ? favouriteView(doc, target) : null;
    })
    .filter(Boolean);
  return {
    results,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const addFavourite = async ({ userId, targetType, targetId } = {}) => {
  const target = await discoveryService.getTargetSummaryOrThrow(targetType, targetId);
  const existing = await Favourite.findOne({
    user: { $eq: userId },
    targetType: { $eq: targetType },
    targetId: { $eq: targetId },
  }).lean();
  if (existing) return { favourite: favouriteView(existing, target), created: false };

  const total = await Favourite.countDocuments({ user: { $eq: userId } });
  if (total >= MAX_FAVOURITES_PER_USER) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Favourite limit reached', true, '', 'FAVOURITE_LIMIT_REACHED');
  }
  try {
    const created = await Favourite.create({ user: userId, targetType, targetId });
    return { favourite: favouriteView(created.toObject(), target), created: true };
  } catch (error) {
    if (error.code === 11000) {
      const raced = await Favourite.findOne({
        user: { $eq: userId },
        targetType: { $eq: targetType },
        targetId: { $eq: targetId },
      }).lean();
      if (raced) return { favourite: favouriteView(raced, target), created: false };
    }
    throw error;
  }
};

const removeFavourite = async ({ userId, targetType, targetId } = {}) => {
  await Favourite.deleteOne({ user: userId, targetType, targetId });
};

module.exports = {
  MAX_FAVOURITES_PER_USER,
  listFavourites,
  addFavourite,
  removeFavourite,
};
