/* eslint-disable no-param-reassign */
const httpStatus = require('http-status');
const ApiError = require('../utils/ApiError');
const { GuideProfile, Tour, User } = require('../models');
const auditService = require('./audit.service');
const outboundWebhookService = require('./outboundWebhook.service');

const GUIDE_REVIEW_ACTIONS = Object.freeze({ approve: 'verified', reject: 'rejected', suspend: 'suspended' });

const profileNotFound = () =>
  new ApiError(httpStatus.NOT_FOUND, 'Guide profile not found', true, '', 'GUIDE_PROFILE_NOT_FOUND');
const publicNotFound = () => new ApiError(httpStatus.NOT_FOUND, 'Guide profile not found', true, '', 'GUIDE_NOT_FOUND');
const invalidStatus = (message) => new ApiError(httpStatus.CONFLICT, message, true, '', 'GUIDE_INVALID_STATUS');

const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc || {});
const normalizeText = (value) => {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed || null;
};
const normalizeList = (values) => {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  return values.reduce((result, value) => {
    const normalized = normalizeText(value);
    if (!normalized) return result;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return result;
    seen.add(key);
    result.push(normalized);
    return result;
  }, []);
};
const dateValue = (value) => (value === undefined || value === null || value === '' ? null : new Date(value));
const normalizeReason = (reason) => normalizeText(reason);
const sameDate = (a, b) => {
  const first = dateValue(a);
  const second = dateValue(b);
  if (!first && !second) return true;
  if (!first || !second) return false;
  return first.getTime() === second.getTime();
};

const safePagination = (page, limit, defaultLimit = 20, maxLimit = 100) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(maxLimit, Math.max(1, Number(limit) || defaultLimit));
  return { safePage, safeLimit };
};

const selfView = (doc) => {
  const profile = plain(doc);
  const licence = profile.licence || {};
  const availability = profile.availability || {};
  const verification = profile.verification || {};
  return {
    id: String(profile._id),
    userId: String(profile.user),
    profileType: profile.profileType || 'guide',
    displayName: profile.displayName || null,
    bio: profile.bio || null,
    licence: {
      number: licence.number || null,
      authority: licence.authority || null,
      issuedAt: licence.issuedAt || null,
      expiresAt: licence.expiresAt || null,
    },
    languages: Array.isArray(profile.languages) ? profile.languages : [],
    specialties: Array.isArray(profile.specialties) ? profile.specialties : [],
    availability: {
      status: availability.status || 'available',
      availableFrom: availability.availableFrom || null,
      availableUntil: availability.availableUntil || null,
      notes: availability.notes || null,
    },
    verification: {
      status: verification.status || 'unsubmitted',
      submittedAt: verification.submittedAt || null,
      reviewedAt: verification.reviewedAt || null,
      reviewedBy: verification.reviewedBy ? String(verification.reviewedBy) : null,
      reason: verification.reason || null,
    },
    createdAt: profile.createdAt || null,
    updatedAt: profile.updatedAt || null,
  };
};

const publicView = (doc, user, stats) => {
  const profile = plain(doc);
  const licence = profile.licence || {};
  const availability = profile.availability || {};
  return {
    id: String(profile._id),
    profileType: profile.profileType || 'guide',
    displayName: profile.displayName || (user && user.username) || null,
    bio: profile.bio || null,
    licence: {
      number: licence.number || null,
      authority: licence.authority || null,
      issuedAt: licence.issuedAt || null,
      expiresAt: licence.expiresAt || null,
    },
    languages: Array.isArray(profile.languages) ? profile.languages : [],
    specialties: Array.isArray(profile.specialties) ? profile.specialties : [],
    availability: {
      status: availability.status || 'available',
      availableFrom: availability.availableFrom || null,
      availableUntil: availability.availableUntil || null,
      notes: availability.notes || null,
    },
    verification: {
      status: 'verified',
      verifiedAt: (profile.verification && profile.verification.reviewedAt) || null,
    },
    ratings: stats || { average: 0, quantity: 0, toursCount: 0 },
    user: user ? { id: String(user._id), username: user.username } : null,
  };
};

const adminView = (doc, user) => ({
  ...selfView(doc),
  user: user ? { id: String(user._id), username: user.username, email: user.email, role: user.role } : null,
});

const getUserMap = async (ids) => {
  const uniqueIds = [...new Set(ids.map((id) => String(id)))];
  if (!uniqueIds.length) return new Map();
  const users = await User.find({ _id: { $in: uniqueIds } })
    .select('username email role')
    .lean();
  return new Map(users.map((user) => [String(user._id), user]));
};

const ratingsByGuide = async (guideIds) => {
  const map = new Map();
  if (!guideIds.length) return map;
  const rows = await Tour.aggregate([
    { $match: { guides: { $in: guideIds }, secretTour: { $ne: true }, deletedAt: null } },
    { $unwind: '$guides' },
    { $match: { guides: { $in: guideIds } } },
    {
      $group: {
        _id: '$guides',
        toursCount: { $sum: 1 },
        ratingsQuantity: { $sum: { $ifNull: ['$ratingsQuantity', 0] } },
        weighted: {
          $sum: {
            $multiply: [{ $ifNull: ['$ratingsAverage', 0] }, { $ifNull: ['$ratingsQuantity', 0] }],
          },
        },
      },
    },
  ]);
  rows.forEach((row) => {
    const quantity = row.ratingsQuantity || 0;
    map.set(String(row._id), {
      average: quantity > 0 ? Math.round((row.weighted / quantity) * 10) / 10 : 0,
      quantity,
      toursCount: row.toursCount || 0,
    });
  });
  return map;
};

const findProfileForUser = async (user) => {
  const profile = await GuideProfile.findOne({ user: user._id });
  if (!profile) throw profileNotFound();
  return profile;
};

const getOwnProfile = async (user) => {
  const profile = await findProfileForUser(user);
  return selfView(profile);
};

const applyLicenceUpdates = (profile, licenceUpdates) => {
  if (!licenceUpdates || typeof licenceUpdates !== 'object') return false;
  const current = profile.licence || {};
  let changed = false;
  ['number', 'authority'].forEach((key) => {
    if (licenceUpdates[key] === undefined) return;
    const next = normalizeText(licenceUpdates[key]);
    if ((current[key] || null) !== next) changed = true;
    profile.licence[key] = next;
  });
  ['issuedAt', 'expiresAt'].forEach((key) => {
    if (licenceUpdates[key] === undefined) return;
    const next = dateValue(licenceUpdates[key]);
    if (!sameDate(current[key], next)) changed = true;
    profile.licence[key] = next;
  });
  return changed;
};

const applyAvailabilityUpdates = (profile, availabilityUpdates) => {
  if (!availabilityUpdates || typeof availabilityUpdates !== 'object') return;
  if (availabilityUpdates.status !== undefined) profile.availability.status = availabilityUpdates.status;
  if (availabilityUpdates.availableFrom !== undefined) {
    profile.availability.availableFrom = dateValue(availabilityUpdates.availableFrom);
  }
  if (availabilityUpdates.availableUntil !== undefined) {
    profile.availability.availableUntil = dateValue(availabilityUpdates.availableUntil);
  }
  if (availabilityUpdates.notes !== undefined) profile.availability.notes = normalizeText(availabilityUpdates.notes);
  const { availableFrom, availableUntil } = profile.availability;
  if (availableFrom && availableUntil && new Date(availableFrom).getTime() > new Date(availableUntil).getTime()) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'availableFrom must be before or equal to availableUntil',
      true,
      '',
      'GUIDE_AVAILABILITY_INVALID'
    );
  }
};

const upsertOwnProfile = async ({ user, updates = {}, requestId } = {}) => {
  let profile = await GuideProfile.findOne({ user: user._id });
  const created = !profile;
  if (!profile) {
    profile = new GuideProfile({ user: user._id, displayName: user.username });
  }

  if (updates.profileType !== undefined) profile.profileType = updates.profileType;
  if (updates.displayName !== undefined) profile.displayName = normalizeText(updates.displayName) || user.username;
  if (updates.bio !== undefined) profile.bio = normalizeText(updates.bio);
  if (updates.languages !== undefined) {
    profile.languages = normalizeList(updates.languages);
    profile.languageKeys = profile.languages.map((language) => language.toLowerCase());
  }
  if (updates.specialties !== undefined) {
    profile.specialties = normalizeList(updates.specialties);
    profile.specialtyKeys = profile.specialties.map((specialty) => specialty.toLowerCase());
  }
  const licenceChanged = applyLicenceUpdates(profile, updates.licence);
  applyAvailabilityUpdates(profile, updates.availability);

  let resetVerification = false;
  if (licenceChanged && profile.verification && profile.verification.status === 'verified') {
    profile.verification.status = 'unsubmitted';
    profile.verification.submittedAt = null;
    profile.verification.reviewedAt = null;
    profile.verification.reviewedBy = null;
    profile.verification.reason = null;
    resetVerification = true;
  }

  await profile.save();
  await auditService.recordAuditSafe({
    action: 'guide_profile.updated',
    resourceType: 'guide_profile',
    resourceId: profile._id,
    actor: user,
    requestId,
    metadata: { created, profileType: profile.profileType },
  });
  if (resetVerification) {
    await auditService.recordAuditSafe({
      action: 'guide_profile.verification_reset',
      resourceType: 'guide_profile',
      resourceId: profile._id,
      actor: user,
      requestId,
      reason: 'licence_changed',
      metadata: { profileType: profile.profileType },
    });
  }
  return { profile: selfView(profile), created };
};

const submitOwnVerification = async ({ user, requestId } = {}) => {
  const profile = await findProfileForUser(user);
  const { status } = profile.verification;
  if (status === 'pending') return { profile: selfView(profile), alreadyPending: true };
  if (status === 'verified' || status === 'suspended') {
    throw invalidStatus(`Cannot submit a guide profile with status ${status}`);
  }

  const missing = [];
  if (!profile.displayName) missing.push('displayName');
  if (!profile.licence || !profile.licence.number) missing.push('licence.number');
  if (!profile.licence || !profile.licence.authority) missing.push('licence.authority');
  if (!profile.licence || !profile.licence.expiresAt) missing.push('licence.expiresAt');
  if (!profile.languages || !profile.languages.length) missing.push('languages');
  if (!profile.specialties || !profile.specialties.length) missing.push('specialties');
  if (missing.length) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Complete your guide profile before submitting: ${missing.join(', ')}`,
      true,
      '',
      'GUIDE_PROFILE_INCOMPLETE'
    );
  }
  if (new Date(profile.licence.expiresAt).getTime() <= Date.now()) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Licence has expired', true, '', 'GUIDE_LICENCE_EXPIRED');
  }

  profile.verification.status = 'pending';
  profile.verification.submittedAt = new Date();
  profile.verification.reviewedAt = null;
  profile.verification.reviewedBy = null;
  profile.verification.reason = null;
  await profile.save();
  await auditService.recordAuditSafe({
    action: 'guide_profile.submitted',
    resourceType: 'guide_profile',
    resourceId: profile._id,
    actor: user,
    requestId,
    metadata: { profileType: profile.profileType },
  });
  return { profile: selfView(profile), alreadyPending: false };
};

const listPublicGuides = async ({ type, language, specialty, availability, page = 1, limit = 20 } = {}) => {
  const { safePage, safeLimit } = safePagination(page, limit, 20, 50);
  const filter = {
    'verification.status': 'verified',
    'licence.expiresAt': { $gt: new Date() },
  };
  if (type) filter.profileType = { $eq: type };
  if (availability) filter['availability.status'] = { $eq: availability };
  if (language) {
    filter.languageKeys = { $eq: String(language).trim().toLowerCase() };
  }
  if (specialty) {
    filter.specialtyKeys = { $eq: String(specialty).trim().toLowerCase() };
  }
  const [docs, totalResults] = await Promise.all([
    GuideProfile.find(filter)
      .sort({ 'verification.reviewedAt': -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    GuideProfile.countDocuments(filter),
  ]);
  const users = await getUserMap(docs.map((doc) => doc.user));
  const stats = await ratingsByGuide(docs.map((doc) => doc.user));
  const results = docs
    .map((doc) => {
      const user = users.get(String(doc.user));
      if (!user) return null;
      return publicView(doc, user, stats.get(String(doc.user)));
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

const getPublicGuide = async ({ guideId } = {}) => {
  const doc = await GuideProfile.findOne({
    _id: guideId,
    'verification.status': 'verified',
    'licence.expiresAt': { $gt: new Date() },
  }).lean();
  if (!doc) throw publicNotFound();
  const users = await getUserMap([doc.user]);
  const user = users.get(String(doc.user));
  if (!user) throw publicNotFound();
  const stats = await ratingsByGuide([doc.user]);
  return publicView(doc, user, stats.get(String(doc.user)));
};

const listAdminGuides = async ({ status, type, language, specialty, page = 1, limit = 25 } = {}) => {
  const { safePage, safeLimit } = safePagination(page, limit, 25, 100);
  const filter = {};
  if (status) filter['verification.status'] = { $eq: status };
  if (type) filter.profileType = { $eq: type };
  if (language) {
    filter.languageKeys = { $eq: String(language).trim().toLowerCase() };
  }
  if (specialty) {
    filter.specialtyKeys = { $eq: String(specialty).trim().toLowerCase() };
  }
  const [docs, totalResults] = await Promise.all([
    GuideProfile.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    GuideProfile.countDocuments(filter),
  ]);
  const users = await getUserMap(docs.map((doc) => doc.user));
  return {
    results: docs.map((doc) => adminView(doc, users.get(String(doc.user)) || null)),
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const reviewGuide = async ({ guideId, actor, action, reason, requestId } = {}) => {
  const nextStatus = GUIDE_REVIEW_ACTIONS[action];
  if (!nextStatus) throw new Error(`Unsupported guide review action: ${action}`);
  const profile = await GuideProfile.findById(guideId);
  if (!profile) throw profileNotFound();
  const currentStatus = profile.verification.status;
  const allowed = action === 'suspend' ? currentStatus === 'verified' : currentStatus === 'pending';
  if (!allowed) {
    throw invalidStatus(`Cannot ${action} a guide profile with status ${currentStatus}`);
  }

  profile.verification.status = nextStatus;
  profile.verification.reviewedAt = new Date();
  profile.verification.reviewedBy = actor._id;
  profile.verification.reason = action === 'approve' ? null : normalizeReason(reason);
  await profile.save();

  await auditService.recordAuditSafe({
    action: `guide_profile.${nextStatus}`,
    resourceType: 'guide_profile',
    resourceId: profile._id,
    actor,
    requestId,
    reason: action === 'approve' ? null : profile.verification.reason,
    metadata: { profileType: profile.profileType, fromStatus: currentStatus },
  });

  const users = await getUserMap([profile.user]);
  const user = users.get(String(profile.user)) || null;
  if (action === 'approve') {
    await outboundWebhookService.emitEventSafe({
      type: 'guide.verified',
      data: {
        guideId: String(profile._id),
        profileType: profile.profileType,
        displayName: profile.displayName,
        languages: profile.languages || [],
        specialties: profile.specialties || [],
        verifiedAt: profile.verification.reviewedAt,
        user: user ? { id: String(user._id), username: user.username } : null,
      },
    });
  }
  return adminView(profile, user);
};

module.exports = {
  getOwnProfile,
  upsertOwnProfile,
  submitOwnVerification,
  listPublicGuides,
  getPublicGuide,
  listAdminGuides,
  reviewGuide,
  _internal: { selfView, publicView, adminView, ratingsByGuide, normalizeList },
};
