const httpStatus = require('http-status');
const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');
const { Wishlist } = require('../models');
const discoveryService = require('./discovery.service');

const MAX_WISHLISTS_PER_USER = 50;
const MAX_ITEMS_PER_WISHLIST = 100;

const wishlistNotFound = () => new ApiError(httpStatus.NOT_FOUND, 'Wishlist not found', true, '', 'WISHLIST_NOT_FOUND');

const duplicateName = () =>
  new ApiError(httpStatus.CONFLICT, 'A wishlist with this name already exists', true, '', 'WISHLIST_NAME_TAKEN');

const normalizeName = (name) => String(name).trim().replace(/\s+/g, ' ');
const nameKeyFor = (name) => normalizeName(name).toLowerCase();
const cleanNote = (note) => {
  if (note === undefined) return null;
  if (note === null) return null;
  const trimmed = String(note).trim();
  return trimmed || null;
};

const safePagination = (page, limit, defaultLimit = 20, maxLimit = 100) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(maxLimit, Math.max(1, Number(limit) || defaultLimit));
  return { safePage, safeLimit };
};

const hydrateWishlist = async (doc) => {
  const plain = doc && typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const items = Array.isArray(plain.items) ? plain.items : [];
  const targets = await discoveryService.getTargetMap(items);
  const hydratedItems = items.map((item) => {
    const target = targets.get(discoveryService.targetKey(item.targetType, item.targetId)) || null;
    return {
      targetType: item.targetType,
      targetId: String(item.targetId),
      note: item.note || null,
      addedAt: item.addedAt,
      available: Boolean(target),
      target,
    };
  });
  return {
    id: String(plain._id),
    name: plain.name,
    description: plain.description || '',
    itemCount: hydratedItems.length,
    items: hydratedItems,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
};

const listWishlists = async ({ userId, page = 1, limit = 20 } = {}) => {
  const { safePage, safeLimit } = safePagination(page, limit);
  const [docs, totalResults] = await Promise.all([
    Wishlist.find({ user: userId })
      .sort({ updatedAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    Wishlist.countDocuments({ user: userId }),
  ]);
  return {
    results: docs.map((doc) => ({
      id: String(doc._id),
      name: doc.name,
      description: doc.description || '',
      itemCount: Array.isArray(doc.items) ? doc.items.length : 0,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    })),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const getWishlist = async ({ userId, wishlistId } = {}) => {
  const doc = await Wishlist.findOne({ _id: wishlistId, user: userId }).lean();
  if (!doc) throw wishlistNotFound();
  return hydrateWishlist(doc);
};

const createWishlist = async ({ userId, name, description } = {}) => {
  const total = await Wishlist.countDocuments({ user: userId });
  if (total >= MAX_WISHLISTS_PER_USER) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Wishlist limit reached', true, '', 'WISHLIST_LIMIT_REACHED');
  }
  const normalized = normalizeName(name);
  const nameKey = nameKeyFor(normalized);
  const existing = await Wishlist.findOne({ user: userId, nameKey }).lean();
  if (existing) throw duplicateName();
  try {
    const created = await Wishlist.create({
      user: userId,
      name: normalized,
      nameKey,
      description: description || '',
    });
    return hydrateWishlist(created);
  } catch (error) {
    if (error.code === 11000) throw duplicateName();
    throw error;
  }
};

const updateWishlist = async ({ userId, wishlistId, updates = {} } = {}) => {
  const wishlist = await Wishlist.findOne({ _id: wishlistId, user: userId });
  if (!wishlist) throw wishlistNotFound();
  if (updates.name !== undefined) {
    const normalized = normalizeName(updates.name);
    const nameKey = nameKeyFor(normalized);
    const duplicate = await Wishlist.findOne({ user: userId, nameKey, _id: { $ne: wishlist._id } }).lean();
    if (duplicate) throw duplicateName();
    wishlist.name = normalized;
    wishlist.nameKey = nameKey;
  }
  if (updates.description !== undefined) wishlist.description = updates.description || '';
  try {
    await wishlist.save();
  } catch (error) {
    if (error.code === 11000) throw duplicateName();
    throw error;
  }
  return hydrateWishlist(wishlist);
};

const deleteWishlist = async ({ userId, wishlistId } = {}) => {
  const result = await Wishlist.deleteOne({ _id: wishlistId, user: userId });
  if (!result.deletedCount) throw wishlistNotFound();
};

const addWishlistItem = async ({ userId, wishlistId, targetType, targetId, note } = {}) => {
  await discoveryService.getTargetSummaryOrThrow(targetType, targetId);
  const wishlist = await Wishlist.findOne({ _id: wishlistId, user: userId }).lean();
  if (!wishlist) throw wishlistNotFound();

  const targetIdObject = new mongoose.Types.ObjectId(targetId);
  const existing = (wishlist.items || []).find(
    (item) => item.targetType === targetType && String(item.targetId) === String(targetIdObject)
  );
  if (existing) {
    if (note !== undefined) {
      await Wishlist.updateOne(
        { _id: wishlist._id, user: userId, items: { $elemMatch: { targetType, targetId: targetIdObject } } },
        { $set: { 'items.$.note': cleanNote(note) } }
      );
    }
    return hydrateWishlist(await Wishlist.findOne({ _id: wishlistId, user: userId }).lean());
  }

  if ((wishlist.items || []).length >= MAX_ITEMS_PER_WISHLIST) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Wishlist item limit reached', true, '', 'WISHLIST_ITEM_LIMIT');
  }

  const updated = await Wishlist.findOneAndUpdate(
    {
      _id: wishlist._id,
      user: userId,
      items: { $not: { $elemMatch: { targetType, targetId: targetIdObject } } },
      $expr: { $lt: [{ $size: { $ifNull: ['$items', []] } }, MAX_ITEMS_PER_WISHLIST] },
    },
    {
      $push: {
        items: {
          targetType,
          targetId: targetIdObject,
          note: cleanNote(note),
          addedAt: new Date(),
        },
      },
    },
    { returnDocument: 'after', runValidators: true }
  ).lean();

  if (!updated) {
    const current = await Wishlist.findOne({ _id: wishlistId, user: userId }).lean();
    if (!current) throw wishlistNotFound();
    const alreadyAdded = (current.items || []).some(
      (item) => item.targetType === targetType && String(item.targetId) === String(targetIdObject)
    );
    if (alreadyAdded) return hydrateWishlist(current);
    throw new ApiError(httpStatus.BAD_REQUEST, 'Wishlist item limit reached', true, '', 'WISHLIST_ITEM_LIMIT');
  }
  return hydrateWishlist(updated);
};

const removeWishlistItem = async ({ userId, wishlistId, targetType, targetId } = {}) => {
  const targetIdObject = new mongoose.Types.ObjectId(targetId);
  const updated = await Wishlist.findOneAndUpdate(
    { _id: wishlistId, user: userId },
    { $pull: { items: { targetType, targetId: targetIdObject } } },
    { returnDocument: 'after' }
  ).lean();
  if (!updated) throw wishlistNotFound();
  return hydrateWishlist(updated);
};

module.exports = {
  MAX_WISHLISTS_PER_USER,
  MAX_ITEMS_PER_WISHLIST,
  listWishlists,
  getWishlist,
  createWishlist,
  updateWishlist,
  deleteWishlist,
  addWishlistItem,
  removeWishlistItem,
};
