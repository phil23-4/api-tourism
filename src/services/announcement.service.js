/* eslint-disable no-await-in-loop, no-restricted-syntax, no-continue */
const httpStatus = require('http-status');
const crypto = require('crypto');
const config = require('../config/config');
const { Announcement, AnnouncementDelivery, Notification, User } = require('../models');
const ApiError = require('../utils/ApiError');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
const auditService = require('./audit.service');
const notificationService = require('./notification.service');
const roleService = require('./role.service');
const templateResolver = require('./notifications/templateResolver');

const audienceFilter = (audience = {}) => {
  const filter = { 'notificationPreferences.marketing': true };
  if (Array.isArray(audience.roles) && audience.roles.length) filter.role = { $in: audience.roles };
  if (Array.isArray(audience.userIds) && audience.userIds.length) filter._id = { $in: audience.userIds };
  return filter;
};

const assertAudience = async (audience = {}) => {
  const roles = audience.roles || [];
  const checks = await Promise.all(roles.map(async (role) => ({ role, exists: await roleService.roleExists(role) })));
  const missing = checks.filter((entry) => !entry.exists).map((entry) => entry.role);
  if (missing.length) {
    throw new ApiError(httpStatus.BAD_REQUEST, `Unknown audience roles: ${missing.join(', ')}`, true, '', 'UNKNOWN_ROLE');
  }
};

const announcementPayload = (announcement, user) => ({
  subject: announcement.title,
  message: announcement.body,
  customerName: user.username || 'traveller',
  preferencesUrl: `${config.clientUrl}/account/notifications`,
  unsubscribeUrl: `${config.publicApiUrl}/notifications/unsubscribe?token=${encodeURIComponent(
    notificationService.createUnsubscribeToken(user._id, 'marketing')
  )}`,
});

const getAnnouncement = async (announcementId) => {
  const announcement = await Announcement.findById(announcementId)
    .populate('createdBy', 'username email role')
    .populate('updatedBy', 'username email role');
  if (!announcement) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Announcement not found', true, '', 'ANNOUNCEMENT_NOT_FOUND');
  }
  return announcement;
};

const listAnnouncements = async ({ status, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  const [results, totalResults] = await Promise.all([
    Announcement.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('createdBy', 'username email role'),
    Announcement.countDocuments(filter),
  ]);
  return {
    results,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.ceil(totalResults / safeLimit),
    totalResults,
  };
};

const createAnnouncement = async ({ title, body, audience = {}, actor, requestId = null }) => {
  await assertAudience(audience);
  const announcement = await Announcement.create({
    title,
    body,
    audience: {
      roles: audience.roles || [],
      userIds: audience.userIds || [],
    },
    createdBy: actor ? actor._id || actor.id : null,
    updatedBy: actor ? actor._id || actor.id : null,
  });
  await auditService.recordAuditSafe({
    action: 'announcement.created',
    resourceType: 'announcement',
    resourceId: announcement._id,
    actor,
    requestId,
    metadata: { title: announcement.title, audience: announcement.audience },
  });
  return announcement;
};

const updateAnnouncement = async ({ announcementId, updates = {}, actor, requestId = null }) => {
  const announcement = await Announcement.findById(announcementId);
  if (!announcement) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Announcement not found', true, '', 'ANNOUNCEMENT_NOT_FOUND');
  }
  if (announcement.status !== 'draft') {
    throw new ApiError(httpStatus.CONFLICT, 'Only draft announcements can be edited', true, '', 'ANNOUNCEMENT_IMMUTABLE');
  }
  if (updates.audience) await assertAudience(updates.audience);
  if (updates.title !== undefined) announcement.title = updates.title;
  if (updates.body !== undefined) announcement.body = updates.body;
  if (updates.audience !== undefined) {
    announcement.audience = {
      roles: updates.audience.roles || [],
      userIds: updates.audience.userIds || [],
    };
  }
  announcement.updatedBy = actor ? actor._id || actor.id : null;
  await announcement.save();
  await auditService.recordAuditSafe({
    action: 'announcement.updated',
    resourceType: 'announcement',
    resourceId: announcement._id,
    actor,
    requestId,
    metadata: { changed: Object.keys(updates) },
  });
  return announcement;
};

const previewAnnouncement = async ({ announcementId }) => {
  const announcement = await getAnnouncement(announcementId);
  const filter = audienceFilter(announcement.audience);
  const [estimatedRecipients, sampleRecipients] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter).sort({ createdAt: 1 }).limit(5).select('username email role').lean(),
  ]);
  const sampleUser = sampleRecipients[0] || { username: 'traveller', _id: null };
  const payload = {
    subject: announcement.title,
    message: announcement.body,
    customerName: sampleUser.username || 'traveller',
    preferencesUrl: `${config.clientUrl}/account/notifications`,
    unsubscribeUrl: null,
  };
  const rendered = await templateResolver.resolveTemplate({
    templateKey: 'announcement',
    channel: 'email',
    locale: 'en',
    payload,
  });
  return {
    announcement,
    estimatedRecipients,
    sampleRecipients: sampleRecipients.map((user) => ({
      id: String(user._id),
      username: user.username,
      email: user.email,
      role: user.role,
    })),
    rendered,
  };
};

const sendAnnouncement = async ({ announcementId, scheduledAt = null, confirm = false, actor, requestId = null }) => {
  if (confirm !== true) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Set confirm=true after reviewing the audience preview',
      true,
      '',
      'ANNOUNCEMENT_CONFIRM_REQUIRED'
    );
  }
  const announcement = await Announcement.findById(announcementId);
  if (!announcement) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Announcement not found', true, '', 'ANNOUNCEMENT_NOT_FOUND');
  }
  if (!['draft', 'scheduled', 'failed'].includes(announcement.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only draft, scheduled, or failed announcements can be sent',
      true,
      '',
      'ANNOUNCEMENT_NOT_SENDABLE'
    );
  }
  const now = new Date();
  const scheduledFor = scheduledAt ? new Date(scheduledAt) : now;
  announcement.scheduledAt = scheduledFor.getTime() <= now.getTime() ? now : scheduledFor;
  announcement.status = 'scheduled';
  announcement.updatedBy = actor ? actor._id || actor.id : null;
  await announcement.save();
  await auditService.recordAuditSafe({
    action: 'announcement.scheduled',
    resourceType: 'announcement',
    resourceId: announcement._id,
    actor,
    requestId,
    metadata: { scheduledAt: announcement.scheduledAt, title: announcement.title },
  });
  return announcement;
};

const cancelAnnouncement = async ({ announcementId, actor, requestId = null }) => {
  const announcement = await Announcement.findById(announcementId);
  if (!announcement) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Announcement not found', true, '', 'ANNOUNCEMENT_NOT_FOUND');
  }
  if (['sent', 'cancelled'].includes(announcement.status)) {
    throw new ApiError(httpStatus.CONFLICT, 'Announcement has already finished', true, '', 'ANNOUNCEMENT_NOT_CANCELLABLE');
  }
  const now = new Date();
  const previousStatus = announcement.status;
  announcement.status = 'cancelled';
  announcement.cancelledAt = now;
  announcement.updatedBy = actor ? actor._id || actor.id : null;
  await announcement.save();
  await Notification.updateMany(
    {
      dedupeKey: { $regex: `^announcement:${announcement._id}:` },
      status: 'pending',
    },
    { $set: { status: 'skipped', lastError: 'Announcement cancelled' } }
  );
  await auditService.recordAuditSafe({
    action: 'announcement.cancelled',
    resourceType: 'announcement',
    resourceId: announcement._id,
    actor,
    requestId,
    metadata: { previousStatus, title: announcement.title },
  });
  return announcement;
};

const processAnnouncement = async (announcement, now) => {
  const leaseOwner = crypto.randomUUID();
  const claimed = await Announcement.findOneAndUpdate(
    {
      _id: announcement._id,
      $or: [{ status: 'scheduled', scheduledAt: { $lte: now } }, { status: 'sending' }],
    },
    {
      $set: {
        status: 'sending',
        startedAt: announcement.startedAt || now,
        leaseOwner,
        leaseExpiresAt: new Date(now.getTime() + config.worker.leaseSeconds * 1000),
      },
      $inc: { attempts: 1 },
    },
    { returnDocument: 'after' }
  );
  if (!claimed) return null;
  const filter = audienceFilter(claimed.audience);
  const recipientCount = await User.countDocuments(filter);
  await Announcement.updateOne({ _id: claimed._id, leaseOwner }, { $set: { recipientCount } });

  let processed = 0;
  let cancelled = false;
  try {
    const cursor = User.find(filter).sort({ _id: 1 }).select('username email role').cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const user of cursor) {
      assertLeaseWritable();
      if (processed % 50 === 0) {
        const latest = await Announcement.findById(claimed._id).select('status cancelledAt').lean();
        if (!latest || latest.status === 'cancelled' || latest.cancelledAt) {
          cancelled = true;
          break;
        }
      }
      const payload = announcementPayload(claimed, user);
      await notificationService.enqueueGenericNotification({
        type: 'announcement',
        channel: 'email',
        recipient: user.email,
        template: 'announcement',
        payload,
        dedupeKey: `announcement:${claimed._id}:${user._id}:email`,
        user: user._id,
        respectPreferences: true,
      });
      await AnnouncementDelivery.updateOne(
        { announcement: claimed._id, user: user._id },
        { $setOnInsert: { deliveredAt: new Date() } },
        { upsert: true, setDefaultsOnInsert: true }
      );
      processed += 1;
    }
    const queuedCount = await Notification.countDocuments({
      dedupeKey: { $regex: `^announcement:${claimed._id}:` },
    });
    if (cancelled) {
      await Announcement.updateOne({ _id: claimed._id, leaseOwner }, { $set: { queuedCount } });
      return { status: 'cancelled', queuedCount, recipientCount, reclaimed: claimed.attempts > 1 };
    }
    const finalized = await Announcement.findOneAndUpdate(
      { _id: claimed._id, status: 'sending', leaseOwner },
      { $set: { status: 'sent', sentAt: new Date(), queuedCount, lastError: null, leaseOwner: null, leaseExpiresAt: null } },
      { returnDocument: 'after' }
    );
    if (!finalized) return { status: 'cancelled', queuedCount, recipientCount };
    await auditService.recordAuditSafe({
      action: 'announcement.sent',
      resourceType: 'announcement',
      resourceId: claimed._id,
      metadata: { recipientCount, queuedCount, title: claimed.title },
    });
    return { status: 'sent', queuedCount, recipientCount, reclaimed: claimed.attempts > 1 };
  } catch (error) {
    const message = String((error && error.message) || error || 'Unknown error').slice(0, 500);
    await Announcement.updateOne(
      { _id: claimed._id, status: 'sending', leaseOwner },
      { $set: { status: 'failed', failedAt: new Date(), lastError: message, leaseOwner: null, leaseExpiresAt: null } }
    );
    return { status: 'failed', error: message, reclaimed: claimed.attempts > 1 };
  }
};

const processDueAnnouncements = async ({ now = new Date(), limit = 10 } = {}) => {
  const due = await Announcement.find({
    $or: [{ status: 'scheduled', scheduledAt: { $lte: now } }, { status: 'sending' }],
  })
    .sort({ scheduledAt: 1, createdAt: 1 })
    .limit(limit)
    .select('_id startedAt');
  const result = { processed: 0, sent: 0, failed: 0, cancelled: 0, reclaimed: 0 };
  for (const announcement of due) {
    assertLeaseWritable();
    const outcome = await processAnnouncement(announcement, now);
    if (!outcome) continue;
    result.processed += 1;
    if (outcome.reclaimed) result.reclaimed += 1;
    if (outcome.status === 'sent') result.sent += 1;
    if (outcome.status === 'failed') result.failed += 1;
    if (outcome.status === 'cancelled') result.cancelled += 1;
  }
  return result;
};

module.exports = {
  listAnnouncements,
  getAnnouncement,
  createAnnouncement,
  updateAnnouncement,
  previewAnnouncement,
  sendAnnouncement,
  cancelAnnouncement,
  processDueAnnouncements,
  _internal: { audienceFilter },
};
