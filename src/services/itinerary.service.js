const httpStatus = require('http-status');
const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');
const { Itinerary } = require('../models');
const discoveryService = require('./discovery.service');

const MAX_ITINERARIES_PER_USER = 50;
const MAX_ITEMS_PER_ITINERARY = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

const itineraryNotFound = () => new ApiError(httpStatus.NOT_FOUND, 'Itinerary not found', true, '', 'ITINERARY_NOT_FOUND');
const itemNotFound = () =>
  new ApiError(httpStatus.NOT_FOUND, 'Itinerary item not found', true, '', 'ITINERARY_ITEM_NOT_FOUND');
const duplicateName = () =>
  new ApiError(httpStatus.CONFLICT, 'An itinerary with this name already exists', true, '', 'ITINERARY_NAME_TAKEN');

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

const validateDates = (startDate, endDate) => {
  if (startDate && endDate && new Date(startDate).getTime() > new Date(endDate).getTime()) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'startDate must be before or equal to endDate',
      true,
      '',
      'ITINERARY_INVALID_DATES'
    );
  }
};

const assertDayWithinDates = (startDate, endDate, day) => {
  if (day === undefined || day === null || !startDate || !endDate) return;
  const tripDays = Math.floor((new Date(endDate).getTime() - new Date(startDate).getTime()) / DAY_MS) + 1;
  if (day > Math.max(1, tripDays)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `day must be between 1 and ${Math.max(1, tripDays)} for this itinerary`,
      true,
      '',
      'ITINERARY_INVALID_DAY'
    );
  }
};

const hydrateItinerary = async (doc) => {
  const plain = doc && typeof doc.toObject === 'function' ? doc.toObject() : doc;
  const items = Array.isArray(plain.items) ? plain.items : [];
  const targets = await discoveryService.getTargetMap(items);
  const hydratedItems = items
    .map((item) => {
      const target = targets.get(discoveryService.targetKey(item.targetType, item.targetId)) || null;
      return {
        targetType: item.targetType,
        targetId: String(item.targetId),
        day: item.day === undefined || item.day === null ? null : item.day,
        order: item.order === undefined || item.order === null ? 0 : item.order,
        note: item.note || null,
        addedAt: item.addedAt,
        available: Boolean(target),
        target,
      };
    })
    .sort((a, b) => {
      const dayA = a.day === null ? Infinity : a.day;
      const dayB = b.day === null ? Infinity : b.day;
      if (dayA !== dayB) return dayA - dayB;
      if (a.order !== b.order) return a.order - b.order;
      return new Date(a.addedAt || 0).getTime() - new Date(b.addedAt || 0).getTime();
    });
  return {
    id: String(plain._id),
    name: plain.name,
    description: plain.description || '',
    startDate: plain.startDate || null,
    endDate: plain.endDate || null,
    itemCount: hydratedItems.length,
    items: hydratedItems,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
};

const listItineraries = async ({ userId, page = 1, limit = 20 } = {}) => {
  const { safePage, safeLimit } = safePagination(page, limit);
  const [docs, totalResults] = await Promise.all([
    Itinerary.find({ user: userId })
      .sort({ updatedAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    Itinerary.countDocuments({ user: userId }),
  ]);
  return {
    results: docs.map((doc) => ({
      id: String(doc._id),
      name: doc.name,
      description: doc.description || '',
      startDate: doc.startDate || null,
      endDate: doc.endDate || null,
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

const getItinerary = async ({ userId, itineraryId } = {}) => {
  const doc = await Itinerary.findOne({ _id: itineraryId, user: userId }).lean();
  if (!doc) throw itineraryNotFound();
  return hydrateItinerary(doc);
};

const createItinerary = async ({ userId, name, description, startDate, endDate } = {}) => {
  const total = await Itinerary.countDocuments({ user: userId });
  if (total >= MAX_ITINERARIES_PER_USER) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Itinerary limit reached', true, '', 'ITINERARY_LIMIT_REACHED');
  }
  validateDates(startDate, endDate);
  const normalized = normalizeName(name);
  const nameKey = nameKeyFor(normalized);
  const existing = await Itinerary.findOne({ user: userId, nameKey }).lean();
  if (existing) throw duplicateName();
  try {
    const created = await Itinerary.create({
      user: userId,
      name: normalized,
      nameKey,
      description: description || '',
      startDate: startDate || null,
      endDate: endDate || null,
    });
    return hydrateItinerary(created);
  } catch (error) {
    if (error.code === 11000) throw duplicateName();
    throw error;
  }
};

const updateItinerary = async ({ userId, itineraryId, updates = {} } = {}) => {
  const itinerary = await Itinerary.findOne({ _id: itineraryId, user: userId });
  if (!itinerary) throw itineraryNotFound();
  if (updates.name !== undefined) {
    const normalized = normalizeName(updates.name);
    const nameKey = nameKeyFor(normalized);
    const duplicate = await Itinerary.findOne({ user: userId, nameKey, _id: { $ne: itinerary._id } }).lean();
    if (duplicate) throw duplicateName();
    itinerary.name = normalized;
    itinerary.nameKey = nameKey;
  }
  if (updates.description !== undefined) itinerary.description = updates.description || '';
  const nextStart = updates.startDate !== undefined ? updates.startDate : itinerary.startDate;
  const nextEnd = updates.endDate !== undefined ? updates.endDate : itinerary.endDate;
  validateDates(nextStart, nextEnd);
  if (updates.startDate !== undefined) itinerary.startDate = updates.startDate || null;
  if (updates.endDate !== undefined) itinerary.endDate = updates.endDate || null;
  try {
    await itinerary.save();
  } catch (error) {
    if (error.code === 11000) throw duplicateName();
    throw error;
  }
  return hydrateItinerary(itinerary);
};

const deleteItinerary = async ({ userId, itineraryId } = {}) => {
  const result = await Itinerary.deleteOne({ _id: itineraryId, user: userId });
  if (!result.deletedCount) throw itineraryNotFound();
};

const addItineraryItem = async ({ userId, itineraryId, targetType, targetId, day, order, note } = {}) => {
  await discoveryService.getTargetSummaryOrThrow(targetType, targetId);
  const itinerary = await Itinerary.findOne({ _id: itineraryId, user: userId }).lean();
  if (!itinerary) throw itineraryNotFound();

  const targetIdObject = new mongoose.Types.ObjectId(targetId);
  const existing = (itinerary.items || []).find(
    (item) => item.targetType === targetType && String(item.targetId) === String(targetIdObject)
  );
  if (existing) {
    assertDayWithinDates(itinerary.startDate, itinerary.endDate, day);
    const set = {};
    if (day !== undefined) set['items.$.day'] = day;
    if (order !== undefined) set['items.$.order'] = order;
    if (note !== undefined) set['items.$.note'] = cleanNote(note);
    if (Object.keys(set).length) {
      await Itinerary.updateOne(
        { _id: itinerary._id, user: userId, items: { $elemMatch: { targetType, targetId: targetIdObject } } },
        { $set: set }
      );
    }
    return hydrateItinerary(await Itinerary.findOne({ _id: itineraryId, user: userId }).lean());
  }

  if ((itinerary.items || []).length >= MAX_ITEMS_PER_ITINERARY) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Itinerary item limit reached', true, '', 'ITINERARY_ITEM_LIMIT');
  }
  assertDayWithinDates(itinerary.startDate, itinerary.endDate, day);

  const updated = await Itinerary.findOneAndUpdate(
    {
      _id: itinerary._id,
      user: userId,
      items: { $not: { $elemMatch: { targetType, targetId: targetIdObject } } },
      $expr: { $lt: [{ $size: { $ifNull: ['$items', []] } }, MAX_ITEMS_PER_ITINERARY] },
    },
    {
      $push: {
        items: {
          targetType,
          targetId: targetIdObject,
          day: day === undefined || day === null ? null : day,
          order: order === undefined || order === null ? 0 : order,
          note: cleanNote(note),
          addedAt: new Date(),
        },
      },
    },
    { returnDocument: 'after', runValidators: true }
  ).lean();

  if (!updated) {
    const current = await Itinerary.findOne({ _id: itineraryId, user: userId }).lean();
    if (!current) throw itineraryNotFound();
    const alreadyAdded = (current.items || []).some(
      (item) => item.targetType === targetType && String(item.targetId) === String(targetIdObject)
    );
    if (alreadyAdded) return hydrateItinerary(current);
    throw new ApiError(httpStatus.BAD_REQUEST, 'Itinerary item limit reached', true, '', 'ITINERARY_ITEM_LIMIT');
  }
  return hydrateItinerary(updated);
};

const updateItineraryItem = async ({ userId, itineraryId, targetType, targetId, updates = {} } = {}) => {
  const itinerary = await Itinerary.findOne({ _id: itineraryId, user: userId });
  if (!itinerary) throw itineraryNotFound();
  const item = (itinerary.items || []).find(
    (candidate) => candidate.targetType === targetType && String(candidate.targetId) === String(targetId)
  );
  if (!item) throw itemNotFound();
  if (updates.day !== undefined) {
    assertDayWithinDates(itinerary.startDate, itinerary.endDate, updates.day);
    item.day = updates.day;
  }
  if (updates.order !== undefined) item.order = updates.order;
  if (updates.note !== undefined) item.note = cleanNote(updates.note);
  await itinerary.save();
  return hydrateItinerary(itinerary);
};

const removeItineraryItem = async ({ userId, itineraryId, targetType, targetId } = {}) => {
  const targetIdObject = new mongoose.Types.ObjectId(targetId);
  const updated = await Itinerary.findOneAndUpdate(
    { _id: itineraryId, user: userId },
    { $pull: { items: { targetType, targetId: targetIdObject } } },
    { returnDocument: 'after' }
  ).lean();
  if (!updated) throw itineraryNotFound();
  return hydrateItinerary(updated);
};

module.exports = {
  MAX_ITINERARIES_PER_USER,
  MAX_ITEMS_PER_ITINERARY,
  listItineraries,
  getItinerary,
  createItinerary,
  updateItinerary,
  deleteItinerary,
  addItineraryItem,
  updateItineraryItem,
  removeItineraryItem,
};
