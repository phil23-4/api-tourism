/* eslint-disable no-restricted-syntax */
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const config = require('../config/config');
const { DATA_EXPORT_FORMAT_VERSION, PRIVACY_REQUEST_TYPES } = require('../config/privacy');
const { tokenTypes } = require('../config/tokens');
const {
  User,
  Profile,
  Booking,
  Payment,
  Refund,
  Invoice,
  CreditNote,
  Payout,
  PayoutAccount,
  Review,
  ReviewReport,
  Favourite,
  Wishlist,
  Itinerary,
  RecentlyViewed,
  GuideProfile,
  SupportTicket,
  SupportMessage,
  Notification,
  AnnouncementDelivery,
  DepositSchedule,
  PromoRedemption,
  ApprovalRequest,
  PrivacyRequest,
  UnsubscribeToken,
  Token,
  MfaCredential,
  MfaChallenge,
  AuditEvent,
} = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');
const consentService = require('./consent.service');
const softDeleteService = require('./softDelete.service');
const mfaService = require('./mfa.service');

const DAY_MS = 24 * 60 * 60 * 1000;

const EXCLUDED_EXPORT_KEYS = new Set([
  'password',
  'token',
  'tokenHash',
  'rotatedTokens',
  'secret',
  'pendingSecret',
  'recoveryCodeHashes',
  'idempotencyKey',
  'providerIdempotencyKey',
  'authorizationCode',
  'accessTokenHash',
  'accessTokenIssuedAt',
  'accessTokenExpiresAt',
  'accessTokenRevokedAt',
  'purgeClaimToken',
  'purgeClaimedAt',
  'purgeClaimExpiresAt',
  '__v',
]);

const scrub = (value) => {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date || Buffer.isBuffer(value) || value instanceof mongoose.Types.ObjectId) return value;
  if (Array.isArray(value)) return value.map((item) => scrub(item));
  return Object.keys(value).reduce((result, key) => {
    if (EXCLUDED_EXPORT_KEYS.has(key)) return result;
    return { ...result, [key]: scrub(value[key]) };
  }, {});
};

const notFound = () =>
  new ApiError(httpStatus.NOT_FOUND, 'Privacy request not found', true, '', 'PRIVACY_REQUEST_NOT_FOUND');

const pendingConflict = () =>
  new ApiError(
    httpStatus.CONFLICT,
    'An erasure request is already pending for this account',
    true,
    '',
    'PRIVACY_REQUEST_PENDING'
  );

const withRequestDates = (now) => ({
  dueAt: new Date(now.getTime() + config.privacy.requestDueDays * DAY_MS),
  expireAt: new Date(now.getTime() + config.privacy.requestRetentionDays * DAY_MS),
});

/**
 * Build a machine-readable copy of the personal data held about the caller.
 * The allow-listed queries only use the subject's own id; passwords, tokens,
 * MFA secrets, idempotency keys, and other users' records are never included.
 */
const buildSubjectExport = async ({ userId, generatedAt }) => {
  const user = await User.findById(userId)
    .select(
      'username email role isEmailVerified notificationPreferences pendingEmail pendingEmailRequestedAt pendingEmailExpiresAt createdAt updatedAt'
    )
    .lean();
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found', true, '', 'USER_NOT_FOUND');

  const [
    profile,
    bookings,
    payments,
    refunds,
    invoices,
    creditNotes,
    payouts,
    payoutAccounts,
    reviews,
    reviewReports,
    favourites,
    wishlists,
    itineraries,
    recentlyViewed,
    guideProfile,
    notifications,
    announcementDeliveries,
    depositSchedules,
    promoRedemptions,
    approvalRequests,
    privacyRequests,
    sessions,
    mfaCredential,
    auditEvents,
    supportTickets,
  ] = await Promise.all([
    Profile.findOne({ user: { $eq: userId } }).lean(),
    Booking.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Payment.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Refund.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Invoice.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    CreditNote.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Payout.find({ recipient: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    PayoutAccount.find({ user: { $eq: userId } }).lean(),
    Review.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    ReviewReport.find({ reporter: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Favourite.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Wishlist.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Itinerary.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    RecentlyViewed.find({ user: { $eq: userId } })
      .sort({ viewedAt: -1 })
      .lean(),
    GuideProfile.findOne({ user: { $eq: userId } }).lean(),
    Notification.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    AnnouncementDelivery.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    DepositSchedule.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    PromoRedemption.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    ApprovalRequest.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    PrivacyRequest.find({ user: { $eq: userId } })
      .sort({ createdAt: 1 })
      .lean(),
    Token.find({ user: { $eq: userId }, type: tokenTypes.REFRESH })
      .select('userAgent ipAddress lastUsedAt expires blacklisted createdAt updatedAt')
      .sort({ createdAt: 1 })
      .lean(),
    MfaCredential.findOne({ user: { $eq: userId } })
      .select('enabled confirmedAt disabledAt recoveryCodesGeneratedAt createdAt updatedAt')
      .lean(),
    AuditEvent.find({
      $or: [{ actorId: { $eq: userId } }, { resourceType: 'user', resourceId: { $eq: userId } }],
    })
      .sort({ createdAt: -1 })
      .limit(500)
      .select('action resourceType resourceId actorRole requestId metadata createdAt')
      .lean(),
    SupportTicket.find({ user: { $eq: userId } })
      .select('-accessTokenHash -accessTokenIssuedAt -accessTokenExpiresAt -accessTokenRevokedAt -__v')
      .sort({ createdAt: 1 })
      .lean(),
  ]);

  const ticketIds = supportTickets.map((ticket) => ticket._id);
  const [supportMessages, consents] = await Promise.all([
    ticketIds.length
      ? SupportMessage.find({ ticket: { $in: ticketIds }, visibility: 'customer' })
          .sort({ createdAt: 1 })
          .lean()
      : Promise.resolve([]),
    consentService.listConsents(userId),
  ]);

  return {
    generatedAt: generatedAt.toISOString(),
    formatVersion: DATA_EXPORT_FORMAT_VERSION,
    subjectId: String(user._id),
    account: scrub(user),
    profile: scrub(profile),
    bookings: scrub(bookings),
    payments: scrub(payments),
    refunds: scrub(refunds),
    invoices: scrub(invoices),
    creditNotes: scrub(creditNotes),
    payouts: scrub(payouts),
    payoutAccounts: scrub(payoutAccounts),
    reviews: scrub(reviews),
    reviewReports: scrub(reviewReports),
    favourites: scrub(favourites),
    wishlists: scrub(wishlists),
    itineraries: scrub(itineraries),
    recentlyViewed: scrub(recentlyViewed),
    guideProfile: scrub(guideProfile),
    notifications: scrub(notifications),
    announcementDeliveries: scrub(announcementDeliveries),
    depositSchedules: scrub(depositSchedules),
    promoRedemptions: scrub(promoRedemptions),
    approvalRequests: scrub(approvalRequests),
    supportTickets: scrub(supportTickets),
    supportMessages: scrub(supportMessages),
    consents,
    privacyRequests: scrub(privacyRequests),
    sessions: scrub(sessions),
    mfa: scrub(mfaCredential),
    auditEvents: scrub(auditEvents),
  };
};

const createAccessRequest = async ({ actor, reason = null, requestId = null }) => {
  const userId = actor._id || actor.id;
  const now = new Date();
  const data = await buildSubjectExport({ userId, generatedAt: now });
  const request = await PrivacyRequest.create({
    user: userId,
    type: 'access',
    status: 'completed',
    reason: reason || null,
    requestedAt: now,
    ...withRequestDates(now),
    processedBy: userId,
    processedAt: now,
    completedAt: now,
    exportFormatVersion: DATA_EXPORT_FORMAT_VERSION,
  });
  await auditService.recordAuditSafe({
    action: 'privacy.access_requested',
    resourceType: 'privacy_request',
    resourceId: request._id,
    actor,
    requestId,
    metadata: { privacyRequestId: String(request._id), formatVersion: DATA_EXPORT_FORMAT_VERSION },
  });
  return { request, data };
};

const createErasureRequest = async ({ actor, currentPassword, mfaCode, reason = null, requestId = null }) => {
  const userId = actor._id || actor.id;
  await mfaService.verifyReauthentication({ user: actor, password: currentPassword, code: mfaCode });

  const now = new Date();
  const existing = await PrivacyRequest.findOne({
    user: { $eq: userId },
    type: 'erasure',
    status: 'pending',
  });
  if (existing) throw pendingConflict();

  let request;
  try {
    request = await PrivacyRequest.create({
      user: userId,
      type: 'erasure',
      status: 'pending',
      reason: reason || null,
      requestedAt: now,
      ...withRequestDates(now),
    });
  } catch (error) {
    if (error.code === 11000) throw pendingConflict();
    throw error;
  }

  await auditService.recordAuditSafe({
    action: 'privacy.erasure_requested',
    resourceType: 'privacy_request',
    resourceId: request._id,
    actor,
    requestId,
    metadata: { privacyRequestId: String(request._id), dueAt: request.dueAt },
  });
  return request;
};

const paginateRequests = async ({ filter, page = 1, limit = 25, populate = null }) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  let query = PrivacyRequest.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .skip((safePage - 1) * safeLimit)
    .limit(safeLimit);
  if (populate) {
    query = query.populate('user', 'username email role').populate('processedBy', 'username email role');
  }
  const [results, totalResults] = await Promise.all([query, PrivacyRequest.countDocuments(filter)]);
  return {
    results,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const listMyRequests = ({ userId, status, type, page, limit }) => {
  const filter = { user: { $eq: userId } };
  if (status) filter.status = { $eq: status };
  if (type) filter.type = { $eq: type };
  return paginateRequests({ filter, page, limit });
};

const getMyRequest = async ({ userId, requestId }) => {
  const request = await PrivacyRequest.findOne({ _id: { $eq: requestId }, user: { $eq: userId } });
  if (!request) throw notFound();
  return request;
};

const cancelMyRequest = async ({ userId, requestId, actor, correlationRequestId = null }) => {
  const request = await PrivacyRequest.findOne({ _id: { $eq: requestId }, user: { $eq: userId } });
  if (!request) throw notFound();
  if (request.status !== 'pending') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only a pending privacy request can be cancelled',
      true,
      '',
      'PRIVACY_REQUEST_NOT_PENDING'
    );
  }
  const now = new Date();
  request.status = 'cancelled';
  request.processedBy = actor._id || actor.id;
  request.processedAt = now;
  request.completedAt = now;
  request.decisionNote = 'Cancelled by data subject';
  await request.save();
  await auditService.recordAuditSafe({
    action: 'privacy.request_cancelled',
    resourceType: 'privacy_request',
    resourceId: request._id,
    actor,
    requestId: correlationRequestId,
  });
  return request;
};

const listAllRequests = ({ status, type, page, limit }) => {
  const filter = {};
  if (status) filter.status = { $eq: status };
  if (type) filter.type = { $eq: type };
  return paginateRequests({ filter, page, limit, populate: true });
};

const getRequestForAdmin = async (requestId) => {
  const request = await PrivacyRequest.findOne({ _id: { $eq: requestId } })
    .populate('user', 'username email role')
    .populate('processedBy', 'username email role');
  if (!request) throw notFound();
  return request;
};

/**
 * Remove the personal data that is not subject to a financial/legal retention
 * duty. The account itself is soft-deleted and immediately purged through the
 * existing deletion guards: a user with reviews is anonymized, otherwise the
 * user and profile are removed. Financial records remain linked to the
 * anonymized subject id as required for accounting and dispute handling.
 */
const eraseSubject = async ({ userId, actor, requestId = null }) => {
  const outcome = { deletionBatchId: null, anonymized: false, purgedCount: 0 };
  const current = await User.findById(userId).setOptions({ includeDeleted: true });
  if (!current) {
    outcome.alreadyRemoved = true;
  } else {
    if (!current.deletedAt) {
      const deleted = await softDeleteService.deleteResource({
        type: 'user',
        id: current._id,
        actor,
        reason: 'Approved data-subject erasure request',
        requestId,
      });
      outcome.deletionBatchId = deleted.batchId;
    }
    const deletedUser = await User.findById(userId).setOptions({ includeDeleted: true });
    if (deletedUser && !deletedUser.purgedAt) {
      const purged = await softDeleteService.purgeResource({
        type: 'user',
        id: userId,
        actor,
        requestId,
        retentionDays: 0,
      });
      outcome.anonymized = Boolean(purged && purged.anonymized);
      outcome.purgedCount = (purged && purged.purgedCount) || 0;
    } else if (deletedUser && deletedUser.purgedAt) {
      outcome.anonymized = true;
    } else {
      outcome.alreadyRemoved = true;
    }
  }

  await consentService.withdrawForErasure({ userId, actor, requestId });
  const tickets = await SupportTicket.find({ user: { $eq: userId } })
    .select('_id')
    .lean();
  const ticketIds = tickets.map((ticket) => ticket._id);
  await Promise.all([
    Notification.deleteMany({ user: { $eq: userId } }),
    Favourite.deleteMany({ user: { $eq: userId } }),
    Wishlist.deleteMany({ user: { $eq: userId } }),
    Itinerary.deleteMany({ user: { $eq: userId } }),
    RecentlyViewed.deleteMany({ user: { $eq: userId } }),
    GuideProfile.deleteMany({ user: { $eq: userId } }),
    UnsubscribeToken.deleteMany({ user: { $eq: userId } }),
    ReviewReport.deleteMany({ reporter: { $eq: userId } }),
    Token.deleteMany({ user: { $eq: userId } }),
    MfaCredential.deleteMany({ user: { $eq: userId } }),
    MfaChallenge.deleteMany({ user: { $eq: userId } }),
    SupportTicket.deleteMany({ user: { $eq: userId } }),
    ticketIds.length ? SupportMessage.deleteMany({ ticket: { $in: ticketIds } }) : Promise.resolve(),
    Review.updateMany({ user: { $eq: userId } }, { $set: { 'authorSnapshot.username': 'Deleted user' } }).setOptions({
      includeDeleted: true,
    }),
  ]);
  return outcome;
};

const decideRequest = async ({ requestId, decision, note = null, actor, correlationRequestId = null }) => {
  const request = await PrivacyRequest.findOne({ _id: { $eq: requestId } });
  if (!request) throw notFound();
  if (request.status !== 'pending') {
    throw new ApiError(httpStatus.CONFLICT, 'Privacy request is no longer pending', true, '', 'PRIVACY_REQUEST_NOT_PENDING');
  }
  if (request.type !== 'erasure') {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only pending erasure requests require a decision',
      true,
      '',
      'PRIVACY_REQUEST_NOT_ERASURE'
    );
  }

  const now = new Date();
  const actorId = actor._id || actor.id;
  if (decision === 'reject') {
    request.status = 'rejected';
    request.decision = 'rejected';
    request.decisionNote = note || null;
    request.processedBy = actorId;
    request.processedAt = now;
    request.completedAt = now;
    await request.save();
    await auditService.recordAuditSafe({
      action: 'privacy.request_rejected',
      resourceType: 'privacy_request',
      resourceId: request._id,
      actor,
      requestId: correlationRequestId,
      metadata: { privacyRequestId: String(request._id) },
    });
    return request;
  }
  if (decision !== 'approve') {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid privacy decision', true, '', 'INVALID_PRIVACY_DECISION');
  }

  const outcome = await eraseSubject({
    userId: request.user,
    actor,
    requestId: correlationRequestId,
  });
  request.status = 'completed';
  request.decision = 'approved';
  request.decisionNote = note || null;
  request.processedBy = actorId;
  request.processedAt = now;
  request.completedAt = now;
  request.outcome = outcome;
  await request.save();
  await auditService.recordAuditSafe({
    action: 'privacy.request_approved',
    resourceType: 'privacy_request',
    resourceId: request._id,
    actor,
    requestId: correlationRequestId,
    metadata: { privacyRequestId: String(request._id), outcome },
  });
  await auditService.recordAuditSafe({
    action: 'privacy.erasure_completed',
    resourceType: 'privacy_request',
    resourceId: request._id,
    actor,
    requestId: correlationRequestId,
    metadata: { privacyRequestId: String(request._id), outcome },
  });
  return request;
};

module.exports = {
  PRIVACY_REQUEST_TYPES,
  buildSubjectExport,
  createAccessRequest,
  createErasureRequest,
  listMyRequests,
  getMyRequest,
  cancelMyRequest,
  listAllRequests,
  getRequestForAdmin,
  decideRequest,
  eraseSubject,
};
