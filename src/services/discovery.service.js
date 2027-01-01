const httpStatus = require('http-status');
const mongoose = require('mongoose');
const ApiError = require('../utils/ApiError');
const { Tour, Attraction, Destination } = require('../models');
const { DISCOVERY_TARGET_TYPES } = require('../config/discovery');
const config = require('../config/config');
const cache = require('../utils/cache');

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const valueOr = (value, fallback) => (value === undefined || value === null ? fallback : value);

const TARGET_COLLECTIONS = {
  tour: Tour.collection,
  attraction: Attraction.collection,
  destination: Destination.collection,
};

const TARGET_PROJECTIONS = {
  tour: {
    name: 1,
    slug: 1,
    category: 1,
    duration: 1,
    difficulty: 1,
    maxGroupSize: 1,
    price: 1,
    currency: 1,
    priceDiscount: 1,
    summary: 1,
    mainImage: 1,
    ratingsAverage: 1,
    ratingsQuantity: 1,
    attraction: 1,
    guides: 1,
  },
  attraction: {
    attractionName: 1,
    altName: 1,
    slug: 1,
    category: 1,
    summary: 1,
    mainImage: 1,
    destination: 1,
    ratingsAverage: 1,
    ratingsQuantity: 1,
    location: 1,
  },
  destination: {
    name: 1,
    slug: 1,
    summary: 1,
    cover: 1,
    keywords: 1,
    location: 1,
  },
};

const visibilityFilter = (type) => {
  if (type === 'tour') return { deletedAt: null, secretTour: { $ne: true } };
  return { deletedAt: null };
};

const targetKey = (type, id) => `${type}:${String(id)}`;

const summarizeTarget = (type, doc) => {
  if (!doc) return null;
  const id = String(doc._id);
  if (type === 'tour') {
    return {
      id,
      type,
      name: doc.name,
      slug: doc.slug || null,
      category: doc.category || null,
      duration: valueOr(doc.duration, null),
      difficulty: doc.difficulty || null,
      maxGroupSize: valueOr(doc.maxGroupSize, null),
      price: valueOr(doc.price, null),
      currency: doc.currency || null,
      priceDiscount: valueOr(doc.priceDiscount, null),
      summary: doc.summary || null,
      mainImage: doc.mainImage || null,
      ratingsAverage: valueOr(doc.ratingsAverage, 0),
      ratingsQuantity: valueOr(doc.ratingsQuantity, 0),
      attraction: doc.attraction ? String(doc.attraction) : null,
    };
  }
  if (type === 'attraction') {
    return {
      id,
      type,
      name: doc.attractionName,
      altName: doc.altName || null,
      slug: doc.slug || null,
      category: doc.category || null,
      summary: doc.summary || null,
      mainImage: doc.mainImage || null,
      destination: doc.destination ? String(doc.destination) : null,
      location: doc.location || null,
      ratingsAverage: valueOr(doc.ratingsAverage, 0),
      ratingsQuantity: valueOr(doc.ratingsQuantity, 0),
    };
  }
  return {
    id,
    type,
    name: doc.name,
    slug: doc.slug || null,
    summary: doc.summary || null,
    cover: doc.cover || null,
    keywords: Array.isArray(doc.keywords) ? doc.keywords : [],
    location: doc.location || null,
  };
};

const groupTargetIds = (items) => {
  const grouped = {};
  items.forEach(({ targetType, targetId }) => {
    if (!DISCOVERY_TARGET_TYPES.includes(targetType) || !targetId) return;
    if (!grouped[targetType]) grouped[targetType] = new Set();
    grouped[targetType].add(String(targetId));
  });
  return grouped;
};

/**
 * Resolve a batch of discovery targets into allow-listed public summaries.
 * Missing, soft-deleted and secret targets are simply omitted.
 */
const getTargetMap = async (items) => {
  const grouped = groupTargetIds(items);
  const map = new Map();
  await Promise.all(
    Object.entries(grouped).map(async ([type, ids]) => {
      const objectIds = [...ids].map((id) => new mongoose.Types.ObjectId(id));
      const docs = await TARGET_COLLECTIONS[type]
        .find({ _id: { $in: objectIds }, ...visibilityFilter(type) }, { projection: TARGET_PROJECTIONS[type] })
        .toArray();
      docs.forEach((doc) => map.set(targetKey(type, doc._id), summarizeTarget(type, doc)));
    })
  );
  return map;
};

const getTargetSummaryOrThrow = async (targetType, targetId) => {
  const projection = TARGET_PROJECTIONS[targetType];
  const doc = await TARGET_COLLECTIONS[targetType].findOne(
    { _id: new mongoose.Types.ObjectId(targetId), ...visibilityFilter(targetType) },
    { projection }
  );
  if (!doc) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Target not found', true, '', 'TARGET_NOT_FOUND');
  }
  return summarizeTarget(targetType, doc);
};

const autocomplete = async ({ q, limit = 5, type } = {}) => {
  const term = String(q || '').trim();
  const safeLimit = Math.min(10, Math.max(1, Number(limit) || 5));
  const cacheKey = `autocomplete:${type || 'all'}:${safeLimit}:${term.toLowerCase()}`;
  const cached = await cache.getJson(cacheKey);
  if (cached) return cached;
  // eslint-disable-next-line security/detect-non-literal-regexp
  const prefix = new RegExp(`^${escapeRegex(term)}`, 'i');
  const types = type ? [type] : DISCOVERY_TARGET_TYPES;
  const suggestions = { tours: [], attractions: [], destinations: [] };

  await Promise.all(
    types.map(async (targetType) => {
      if (targetType === 'tour') {
        const docs = await Tour.collection
          .find({ ...visibilityFilter('tour'), name: prefix }, { projection: TARGET_PROJECTIONS.tour })
          .sort({ name: 1, _id: 1 })
          .limit(safeLimit)
          .toArray();
        suggestions.tours = docs.map((doc) => {
          const summary = summarizeTarget('tour', doc);
          return {
            type: 'tour',
            id: summary.id,
            name: summary.name,
            slug: summary.slug,
            category: summary.category,
            difficulty: summary.difficulty,
            duration: summary.duration,
            price: summary.price,
            currency: summary.currency,
            mainImage: summary.mainImage,
          };
        });
        return;
      }
      if (targetType === 'attraction') {
        const docs = await Attraction.collection
          .find(
            { ...visibilityFilter('attraction'), $or: [{ attractionName: prefix }, { altName: prefix }] },
            { projection: TARGET_PROJECTIONS.attraction }
          )
          .sort({ attractionName: 1, _id: 1 })
          .limit(safeLimit)
          .toArray();
        suggestions.attractions = docs.map((doc) => {
          const summary = summarizeTarget('attraction', doc);
          return {
            type: 'attraction',
            id: summary.id,
            name: summary.name,
            slug: summary.slug,
            category: summary.category,
            destination: summary.destination,
            ratingsAverage: summary.ratingsAverage,
            ratingsQuantity: summary.ratingsQuantity,
            mainImage: summary.mainImage,
          };
        });
        return;
      }
      const docs = await Destination.collection
        .find({ ...visibilityFilter('destination'), name: prefix }, { projection: TARGET_PROJECTIONS.destination })
        .sort({ name: 1, _id: 1 })
        .limit(safeLimit)
        .toArray();
      suggestions.destinations = docs.map((doc) => {
        const summary = summarizeTarget('destination', doc);
        return {
          type: 'destination',
          id: summary.id,
          name: summary.name,
          slug: summary.slug,
          summary: summary.summary,
        };
      });
    })
  );

  const result = { query: term, suggestions };
  await cache.setJson(cacheKey, result, config.redis.cacheTtlSeconds);
  return result;
};

const guideIdsOf = (doc) =>
  (Array.isArray(doc.guides) ? doc.guides : []).map((guide) => String(guide && guide._id ? guide._id : guide));

const similarTours = async ({ tourId, limit = 5 } = {}) => {
  const safeLimit = Math.min(10, Math.max(1, Number(limit) || 5));
  const cacheKey = `similar-tours:${tourId}:${safeLimit}`;
  const cached = await cache.getJson(cacheKey);
  if (cached) return cached;
  const source = await Tour.collection.findOne(
    { _id: new mongoose.Types.ObjectId(tourId), ...visibilityFilter('tour') },
    { projection: TARGET_PROJECTIONS.tour }
  );
  if (!source) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Tour not found', true, '', 'TOUR_NOT_FOUND');
  }

  const conditions = [];
  if (source.attraction) conditions.push({ attraction: source.attraction });
  if (source.category) conditions.push({ category: source.category });
  if (source.difficulty) conditions.push({ difficulty: source.difficulty });
  const sourceGuides = guideIdsOf(source);
  if (sourceGuides.length) conditions.push({ guides: { $in: source.guides } });

  let candidates = [];
  if (conditions.length) {
    candidates = await Tour.collection
      .find(
        {
          _id: { $ne: source._id },
          ...visibilityFilter('tour'),
          $or: conditions,
        },
        { projection: TARGET_PROJECTIONS.tour }
      )
      .limit(80)
      .toArray();
  }

  const scored = candidates.map((candidate) => {
    let score = 0;
    const reasons = [];
    if (source.attraction && candidate.attraction && String(source.attraction) === String(candidate.attraction)) {
      score += 4;
      reasons.push('same_attraction');
    }
    if (source.category && candidate.category && source.category === candidate.category) {
      score += 3;
      reasons.push('same_category');
    }
    if (source.difficulty && candidate.difficulty && source.difficulty === candidate.difficulty) {
      score += 1;
      reasons.push('same_difficulty');
    }
    const candidateGuides = guideIdsOf(candidate);
    if (sourceGuides.some((guide) => candidateGuides.includes(guide))) {
      score += 2;
      reasons.push('shared_guide');
    }
    if (
      source.currency &&
      candidate.currency === source.currency &&
      Number.isFinite(source.price) &&
      Number.isFinite(candidate.price) &&
      source.price > 0 &&
      candidate.price > 0
    ) {
      const difference = Math.abs(source.price - candidate.price);
      const closeness = 1 - difference / Math.max(source.price, candidate.price);
      score += 2 * Math.max(0, closeness);
      if (closeness >= 0.5) reasons.push('similar_price');
    }
    return { candidate, score: Math.round(score * 100) / 100, reasons };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ratingA = a.candidate.ratingsAverage || 0;
    const ratingB = b.candidate.ratingsAverage || 0;
    if (ratingB !== ratingA) return ratingB - ratingA;
    const quantityA = a.candidate.ratingsQuantity || 0;
    const quantityB = b.candidate.ratingsQuantity || 0;
    if (quantityB !== quantityA) return quantityB - quantityA;
    return String(a.candidate.name || '').localeCompare(String(b.candidate.name || ''));
  });

  const sourceSummary = summarizeTarget('tour', source);
  const result = {
    source: { id: sourceSummary.id, name: sourceSummary.name, slug: sourceSummary.slug },
    similarTours: scored.slice(0, safeLimit).map(({ candidate, score, reasons }) => ({
      ...summarizeTarget('tour', candidate),
      matchScore: score,
      matchReasons: reasons,
    })),
  };
  await cache.setJson(cacheKey, result, config.redis.cacheTtlSeconds);
  return result;
};

module.exports = {
  escapeRegex,
  summarizeTarget,
  targetKey,
  getTargetMap,
  getTargetSummaryOrThrow,
  autocomplete,
  similarTours,
  _internal: { groupTargetIds, guideIdsOf },
};
