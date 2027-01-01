/* eslint-disable no-await-in-loop */
const crypto = require('crypto');
const httpStatus = require('http-status');
const mongoose = require('mongoose');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
const { tokenTypes } = require('../config/tokens');
const emailService = require('./email.service');
const tokenService = require('./token.service');
const smsProvider = require('./notifications/sms.provider');
const whatsappProvider = require('./notifications/whatsapp.provider');
const templateResolver = require('./notifications/templateResolver');
const { renderCodeTemplate } = require('./notifications/templateRegistry');
const consentService = require('./consent.service');
const { Booking, Notification, Profile, Refund, UnsubscribeToken: UserUnsubscribeToken, User } = require('../models');

const PREFERENCE_BY_TYPE = {
  'booking.reminder': 'reminders',
  'booking.review_request': 'reviewRequests',
  announcement: 'marketing',
};
// Auth emails carry a single-use link. Check the same token row the consuming
// endpoint will require immediately before delivery so a late retry or an old
// outbox backlog cannot send a link that is already dead.
const AUTH_TOKEN_TYPE_BY_TEMPLATE = {
  'auth.verify_email': tokenTypes.VERIFY_EMAIL,
  'auth.password_reset': tokenTypes.RESET_PASSWORD,
  'auth.account_exists': tokenTypes.RESET_PASSWORD,
  'auth.account_restore': tokenTypes.RESTORE_ACCOUNT,
  'auth.email_change_verification': tokenTypes.EMAIL_CHANGE,
};
const DEFAULT_PREFERENCES = {
  bookingUpdates: true,
  reminders: true,
  reviewRequests: true,
  sms: false,
  whatsapp: false,
  marketing: false,
};
const UNSUBSCRIBE_SCOPES = {
  all: ['bookingUpdates', 'reminders', 'reviewRequests', 'sms', 'whatsapp', 'marketing'],
  booking_updates: ['bookingUpdates'],
  reminders: ['reminders'],
  review_requests: ['reviewRequests'],
  marketing: ['marketing'],
};

const normalizePreferences = (preferences = {}) => ({
  bookingUpdates: preferences.bookingUpdates !== false,
  reminders: preferences.reminders !== false,
  reviewRequests: preferences.reviewRequests !== false,
  sms: preferences.sms === true,
  whatsapp: preferences.whatsapp === true,
  marketing: preferences.marketing === true,
});

const preferenceKeyForType = (type) => PREFERENCE_BY_TYPE[type] || 'bookingUpdates';

const isNotificationAllowed = async (userId, type, channel = 'email') => {
  if (!userId) return true;
  const user = await User.findById(userId).select('notificationPreferences');
  if (!user) return false;
  const preferences = normalizePreferences(user.notificationPreferences);
  if (channel === 'sms' && (!config.notifications.sms.enabled || !preferences.sms)) return false;
  if (channel === 'whatsapp' && (!config.notifications.whatsapp.enabled || !preferences.whatsapp)) return false;
  return preferences[preferenceKeyForType(type)] !== false;
};

const getPreferences = async (userId) => {
  const user = await User.findById(userId).select('notificationPreferences');
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found', true, '', 'USER_NOT_FOUND');
  return normalizePreferences(user.notificationPreferences);
};

const updatePreferences = async (userId, updates, { actor = null, requestId = null } = {}) => {
  const set = Object.keys(DEFAULT_PREFERENCES).reduce(
    (result, key) =>
      key !== 'marketing' && typeof updates[key] === 'boolean'
        ? { ...result, [`notificationPreferences.${key}`]: updates[key] }
        : result,
    {}
  );
  let user = null;
  if (Object.keys(set).length) {
    user = await User.findByIdAndUpdate(userId, { $set: set }, { returnDocument: 'after', runValidators: true });
  }
  if (typeof updates.marketing === 'boolean') {
    await consentService.syncMarketingPreferenceConsent({
      userId,
      granted: updates.marketing,
      actor,
      requestId,
    });
    user = await User.findById(userId);
  }
  if (!user) user = await User.findById(userId);
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found', true, '', 'USER_NOT_FOUND');
  return normalizePreferences(user.notificationPreferences);
};

const unsubscribeSecret = () => config.jwt.secret;
const unsubscribeSignature = (payload) =>
  crypto.createHmac('sha256', unsubscribeSecret()).update(payload).digest('base64url');

const unsubscribeInvalid = () =>
  new ApiError(httpStatus.BAD_REQUEST, 'Invalid or expired unsubscribe link', true, '', 'INVALID_UNSUBSCRIBE_TOKEN');

const createUnsubscribeToken = (userId, scope = 'all', now = Date.now()) => {
  if (!UNSUBSCRIBE_SCOPES[scope]) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid unsubscribe scope', true, '', 'INVALID_UNSUBSCRIBE_SCOPE');
  }
  const exp = now + config.notifications.unsubscribeTokenMinutes * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({ uid: userId.toString(), scope, v: 2, exp, jti: new mongoose.Types.ObjectId().toString() })
  ).toString('base64url');
  return `${payload}.${unsubscribeSignature(payload)}`;
};

const verifyUnsubscribeToken = (token, { now = Date.now() } = {}) => {
  try {
    const [payload, signature] = String(token || '').split('.');
    if (!payload || !signature) throw new Error('malformed token');
    const expected = unsubscribeSignature(payload);
    if (Buffer.byteLength(signature) !== Buffer.byteLength(expected)) throw new Error('bad signature');
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new Error('bad signature');
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (
      decoded.v !== 2 ||
      !decoded.uid ||
      !mongoose.isValidObjectId(decoded.uid) ||
      !UNSUBSCRIBE_SCOPES[decoded.scope] ||
      !mongoose.isValidObjectId(decoded.jti) ||
      !Number.isFinite(decoded.exp) ||
      decoded.exp <= now
    ) {
      throw new Error('invalid payload');
    }
    return decoded;
  } catch (error) {
    throw unsubscribeInvalid();
  }
};

const unsubscribe = async (token) => {
  const decoded = verifyUnsubscribeToken(token);
  const now = new Date();
  const tokenId = new mongoose.Types.ObjectId(decoded.jti);
  const existing = await UserUnsubscribeToken.findOne({ _id: tokenId }).lean();
  if (existing) {
    if (existing.usedAt || existing.expiresAt <= now) throw unsubscribeInvalid();
    const claimed = await UserUnsubscribeToken.findOneAndUpdate(
      { _id: tokenId, usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { returnDocument: 'after' }
    );
    if (!claimed) throw unsubscribeInvalid();
  } else {
    try {
      await UserUnsubscribeToken.create({
        _id: tokenId,
        user: decoded.uid,
        scope: decoded.scope,
        usedAt: now,
        expiresAt: new Date(decoded.exp),
      });
    } catch (error) {
      if (error.code === 11000) throw unsubscribeInvalid();
      throw error;
    }
  }

  const set = UNSUBSCRIBE_SCOPES[decoded.scope].reduce(
    (result, key) => ({ ...result, [`notificationPreferences.${key}`]: false }),
    {}
  );
  const user = await User.findByIdAndUpdate(decoded.uid, { $set: set }, { returnDocument: 'after' });
  if (!user) throw new ApiError(httpStatus.NOT_FOUND, 'User not found', true, '', 'USER_NOT_FOUND');
  await consentService.withdrawForUnsubscribe({ userId: decoded.uid, scope: decoded.scope });
  return normalizePreferences(user.notificationPreferences);
};

const unsubscribeScopeForType = (type) => {
  if (type === 'booking.reminder') return 'reminders';
  if (type === 'booking.review_request') return 'review_requests';
  if (type === 'announcement') return 'marketing';
  return 'booking_updates';
};

const unsubscribeUrlFor = (userId, type) =>
  `${config.publicApiUrl}/notifications/unsubscribe?token=${encodeURIComponent(
    createUnsubscribeToken(userId, unsubscribeScopeForType(type))
  )}`;

const formatDate = (value) => {
  if (!value) return 'the selected date';
  return new Date(value).toISOString().slice(0, 10);
};

const bookingReference = (booking) => `BK-${booking._id.toHexString().slice(-10).toUpperCase()}`;

const bookingPayload = (booking) => ({
  reference: bookingReference(booking),
  customerName: booking.user && booking.user.username ? booking.user.username : 'traveller',
  tourName: booking.tour && booking.tour.name ? booking.tour.name : 'your tour',
  departureDate: formatDate(booking.departureDate),
  partySize: booking.partySize,
  totalPriceMinor: booking.totalPriceMinor,
  currency: booking.currency,
  status: booking.status,
  paymentStatus: booking.paymentStatus,
  holdExpiresAt: booking.holdExpiresAt ? new Date(booking.holdExpiresAt).toISOString() : null,
  cancellationReason: booking.cancellationReason || null,
  refundAmountMinor: booking.refundAmountMinor || 0,
  reviewUrl: booking.tour && booking.tour.slug ? `${config.clientUrl}/tours/${booking.tour.slug}#reviews` : config.clientUrl,
});

// Synchronous compatibility helper for code-only rendering. Delivery uses the
// async resolver so published NotificationTemplate records can override it.
const render = (notification) =>
  renderCodeTemplate(notification) || {
    subject: 'Notification',
    text: (notification.payload && (notification.payload.message || notification.payload.text)) || '',
  };

const enqueue = async (notification) => {
  const now = new Date();
  try {
    return await Notification.findOneAndUpdate(
      { dedupeKey: notification.dedupeKey },
      {
        $setOnInsert: {
          ...notification,
          maxAttempts: notification.maxAttempts || config.notifications.maxAttempts,
          status: 'pending',
          attempts: 0,
          nextAttemptAt: now,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code === 11000) return Notification.findOne({ dedupeKey: notification.dedupeKey });
    throw error;
  }
};

/**
 * Generic outbox entry point. Callers must provide a stable dedupe key so a
 * retried request cannot enqueue the same message twice.
 */
const enqueueGenericNotification = async ({
  type,
  channel = 'email',
  recipient,
  template,
  payload = {},
  dedupeKey,
  booking = null,
  user = null,
  locale = 'en',
  respectPreferences = true,
  maxAttempts,
}) => {
  if (!dedupeKey) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'A dedupeKey is required', true, '', 'NOTIFICATION_DEDUPE_KEY_REQUIRED');
  }
  return enqueue({
    type,
    channel,
    recipient,
    template: template || type,
    payload,
    dedupeKey,
    booking,
    user,
    locale,
    respectPreferences,
    ...(maxAttempts ? { maxAttempts } : {}),
  });
};

const CHANNELS = ['email', 'sms', 'whatsapp'];

const dedupeKeyFor = (base, channel) => (channel === 'email' ? base : `${base}:${channel}`);

const channelRecipient = async (user, channel, getMobile) => {
  if (channel === 'email') return user.email || null;
  return getMobile();
};

const enqueueBookingNotifications = async (bookingId, type, metadata = {}) => {
  const booking = await Booking.findById(bookingId).populate('user', 'username email').populate('tour', 'name slug');
  if (!booking || !booking.user) {
    logger.warn(`Skipping ${type} notification for booking ${bookingId}: no recipient user`);
    return [];
  }

  let mobile;
  const getMobile = async () => {
    if (mobile === undefined) {
      const profile = await Profile.findOne({ user: booking.user._id }).select('contact_details.phone.mobile');
      mobile =
        (profile && profile.contact_details && profile.contact_details.phone && profile.contact_details.phone.mobile) ||
        null;
    }
    return mobile;
  };

  const results = [];
  await CHANNELS.reduce(async (promise, channel) => {
    await promise;
    if (!(await isNotificationAllowed(booking.user._id, type, channel))) {
      results.push({ skipped: true, channel, reason: 'preference' });
      return;
    }
    const recipient = await channelRecipient(booking.user, channel, getMobile);
    if (!recipient) {
      results.push({ skipped: true, channel, reason: 'no_recipient' });
      return;
    }
    results.push(
      await enqueue({
        type,
        channel,
        recipient,
        template: type,
        payload: {
          ...bookingPayload(booking),
          preferencesUrl: `${config.clientUrl}/account/notifications`,
          unsubscribeUrl: channel === 'email' ? unsubscribeUrlFor(booking.user._id, type) : null,
          ...metadata,
        },
        dedupeKey: dedupeKeyFor(`booking:${booking._id}:${type}`, channel),
        booking: booking._id,
        user: booking.user._id,
      })
    );
  }, Promise.resolve());
  return results;
};

const enqueueBookingNotification = async (bookingId, type, metadata = {}) => {
  const results = await enqueueBookingNotifications(bookingId, type, metadata);
  return results[0] || null;
};

const enqueueRefundNotifications = async (refundId) => {
  const refund = await Refund.findById(refundId)
    .populate('user', 'username email')
    .populate({ path: 'booking', populate: { path: 'tour', select: 'name slug' } });
  if (!refund || !refund.user || !refund.booking) {
    logger.warn(`Skipping refund notification for refund ${refundId}: no recipient user`);
    return [];
  }

  let mobile;
  const getMobile = async () => {
    if (mobile === undefined) {
      const profile = await Profile.findOne({ user: refund.user._id }).select('contact_details.phone.mobile');
      mobile =
        (profile && profile.contact_details && profile.contact_details.phone && profile.contact_details.phone.mobile) ||
        null;
    }
    return mobile;
  };

  const results = [];
  await CHANNELS.reduce(async (promise, channel) => {
    await promise;
    if (!(await isNotificationAllowed(refund.user._id, 'booking.refunded', channel))) {
      results.push({ skipped: true, channel, reason: 'preference' });
      return;
    }
    const recipient = await channelRecipient(refund.user, channel, getMobile);
    if (!recipient) {
      results.push({ skipped: true, channel, reason: 'no_recipient' });
      return;
    }
    const payload = {
      ...bookingPayload(refund.booking),
      customerName: refund.user.username || refund.user.email,
      refundReference: refund.reference,
      refundAmountMinor: refund.amountMinor,
      preferencesUrl: `${config.clientUrl}/account/notifications`,
      unsubscribeUrl: channel === 'email' ? unsubscribeUrlFor(refund.user._id, 'booking.refunded') : null,
    };
    results.push(
      await enqueue({
        type: 'booking.refunded',
        channel,
        recipient,
        template: 'booking.refunded',
        payload,
        dedupeKey: dedupeKeyFor(`refund:${refund._id}:succeeded`, channel),
        booking: refund.booking._id,
        user: refund.user._id,
      })
    );
  }, Promise.resolve());
  return results;
};

const enqueueRefundNotification = async (refundId) => {
  const results = await enqueueRefundNotifications(refundId);
  return results[0] || null;
};

const enqueueDueBookingNotifications = async ({
  now = new Date(),
  reminderHours = config.notifications.reminderHoursBeforeDeparture,
  reviewDelayHours = config.notifications.reviewRequestDelayHours,
  limit = config.notifications.batchSize,
} = {}) => {
  const reminderCutoff = new Date(now.getTime() + reminderHours * 60 * 60 * 1000);
  let checked = 0;
  let failed = 0;
  let stale = 0;
  const reminders = await Booking.find({
    status: 'confirmed',
    reminderSentAt: null,
    departureDate: { $gte: now, $lte: reminderCutoff },
  })
    .select('_id')
    .limit(limit);
  checked += reminders.length;

  let reminderCount = 0;
  await reminders.reduce(
    (promise, booking) =>
      promise.then(async () => {
        assertLeaseWritable();
        try {
          const notification = await enqueueBookingNotification(booking._id, 'booking.reminder');
          if (notification) {
            await Booking.updateOne({ _id: booking._id, reminderSentAt: null }, { $set: { reminderSentAt: now } });
            reminderCount += 1;
          } else {
            stale += 1;
          }
        } catch (error) {
          failed += 1;
          logger.warn(`Unable to enqueue reminder for booking ${booking._id}: ${error.message}`);
        }
      }),
    Promise.resolve()
  );

  const reviewCutoff = new Date(now.getTime() - reviewDelayHours * 60 * 60 * 1000);
  const reviews = await Booking.find({
    status: 'completed',
    reviewRequestedAt: null,
    completedAt: { $lte: reviewCutoff },
  })
    .select('_id')
    .limit(limit);
  checked += reviews.length;

  let reviewCount = 0;
  await reviews.reduce(
    (promise, booking) =>
      promise.then(async () => {
        assertLeaseWritable();
        try {
          const notification = await enqueueBookingNotification(booking._id, 'booking.review_request');
          if (notification) {
            await Booking.updateOne({ _id: booking._id, reviewRequestedAt: null }, { $set: { reviewRequestedAt: now } });
            reviewCount += 1;
          } else {
            stale += 1;
          }
        } catch (error) {
          failed += 1;
          logger.warn(`Unable to enqueue review request for booking ${booking._id}: ${error.message}`);
        }
      }),
    Promise.resolve()
  );

  return { reminders: reminderCount, reviewRequests: reviewCount, checked, failed, stale };
};

const recoverStaleLocks = async () => {
  const cutoff = new Date(Date.now() - config.notifications.lockTimeoutMinutes * 60 * 1000);
  const result = await Notification.updateMany(
    { status: 'processing', lockedAt: { $lt: cutoff } },
    { $set: { status: 'pending', lockedAt: null, lockId: null, nextAttemptAt: new Date() } }
  );
  return result.modifiedCount || 0;
};

const claimNext = (lockId) =>
  Notification.findOneAndUpdate(
    { status: 'pending', nextAttemptAt: { $lte: new Date() } },
    { $set: { status: 'processing', lockedAt: new Date(), lockId }, $inc: { attempts: 1 } },
    { sort: { nextAttemptAt: 1 }, returnDocument: 'after' }
  );

/**
 * Deliver a notification this process has already claimed. Keeping the claim
 * and delivery state machine in one function means the scheduled worker and
 * the immediate auth-email path share exactly the same retry semantics.
 */
const deliverClaimedNotification = async (notification, lockId) => {
  try {
    const authTokenType = AUTH_TOKEN_TYPE_BY_TEMPLATE[notification.template || notification.type];
    if (authTokenType) {
      const token = notification.payload && notification.payload.token;
      const tokenDoc = await tokenService.findUsableToken(token, authTokenType);
      if (!tokenDoc || (notification.user && String(tokenDoc.user) !== String(notification.user))) {
        await Notification.updateOne(
          { _id: notification._id, status: 'processing', lockId },
          { $set: { status: 'skipped', lockedAt: null, lockId: null, lastError: 'Auth link is expired or no longer valid' } }
        );
        return 'skipped';
      }
    }

    if (
      notification.respectPreferences !== false &&
      notification.user &&
      !(await isNotificationAllowed(notification.user, notification.type, notification.channel))
    ) {
      await Notification.updateOne(
        { _id: notification._id, status: 'processing', lockId },
        { $set: { status: 'skipped', lockedAt: null, lockId: null, lastError: 'Recipient opted out' } }
      );
      return 'skipped';
    }

    const rendered = await templateResolver.resolveTemplate({
      templateKey: notification.template || notification.type,
      channel: notification.channel,
      locale: notification.locale,
      payload: notification.payload || {},
    });
    if (notification.channel === 'sms') {
      await smsProvider.sendSms(notification.recipient, rendered.text);
    } else if (notification.channel === 'whatsapp') {
      await whatsappProvider.sendWhatsApp(notification.recipient, rendered.text);
    } else {
      await emailService.sendEmail(
        notification.recipient,
        rendered.subject || 'Notification',
        rendered.text,
        rendered.html || undefined
      );
    }
    await Notification.updateOne(
      { _id: notification._id, status: 'processing', lockId },
      { $set: { status: 'sent', sentAt: new Date(), lockedAt: null, lockId: null, lastError: null } }
    );
    return 'sent';
  } catch (error) {
    const exhausted = notification.attempts >= notification.maxAttempts;
    const retryDelay = config.notifications.retryBaseSeconds * 2 ** Math.max(0, notification.attempts - 1) * 1000;
    await Notification.updateOne(
      { _id: notification._id, status: 'processing', lockId },
      {
        $set: {
          status: exhausted ? 'failed' : 'pending',
          nextAttemptAt: exhausted ? notification.nextAttemptAt : new Date(Date.now() + retryDelay),
          lockedAt: null,
          lockId: null,
          lastError: String(error.message || error).slice(0, 500),
        },
      }
    );
    logger.warn(`Notification ${notification._id} ${exhausted ? 'failed' : 'will retry'}: ${error.message}`);
    return exhausted ? 'failed' : 'retry';
  }
};

const claimNotificationById = (notificationId, lockId) =>
  Notification.findOneAndUpdate(
    { _id: notificationId, status: 'pending', nextAttemptAt: { $lte: new Date() } },
    { $set: { status: 'processing', lockedAt: new Date(), lockId }, $inc: { attempts: 1 } },
    { returnDocument: 'after' }
  );

const processOne = async () => {
  const lockId = crypto.randomUUID();
  const notification = await claimNext(lockId);
  if (!notification) return null;
  return deliverClaimedNotification(notification, lockId);
};

/**
 * Claim and deliver one specific outbox row now. Time-sensitive auth mail uses
 * this immediately after enqueueing instead of waiting for the next worker
 * tick. The atomic status claim keeps it safe alongside the scheduled worker;
 * on failure the row is left pending with the normal retry backoff.
 * @param {string|ObjectId} notificationId
 * @returns {Promise<'sent'|'retry'|'failed'|'skipped'|null>}
 */
const deliverNow = async (notificationId) => {
  if (!mongoose.isValidObjectId(notificationId)) return null;
  const lockId = crypto.randomUUID();
  const notification = await claimNotificationById(notificationId, lockId);
  if (!notification) return null;
  return deliverClaimedNotification(notification, lockId);
};

const processPending = async (limit = config.notifications.batchSize) => {
  const recovered = await recoverStaleLocks();
  const result = { sent: 0, retry: 0, failed: 0, skipped: 0, processed: 0, recovered };
  for (let index = 0; index < limit; index += 1) {
    assertLeaseWritable();
    const outcome = await processOne();
    if (!outcome) break;
    result[outcome] += 1;
    result.processed += 1;
  }
  return result;
};

module.exports = {
  enqueue,
  enqueueGenericNotification,
  enqueueBookingNotification,
  enqueueRefundNotification,
  enqueueRefundNotifications,
  enqueueBookingNotifications,
  enqueueDueBookingNotifications,
  getPreferences,
  updatePreferences,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  unsubscribe,
  recoverStaleLocks,
  processPending,
  deliverNow,
  render,
};
