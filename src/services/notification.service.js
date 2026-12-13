/* eslint-disable no-await-in-loop */
const crypto = require('crypto');
const config = require('../config/config');
const logger = require('../config/logger');
const emailService = require('./email.service');
const { Booking, Notification, Refund } = require('../models');

const money = (amountMinor, currency) => `${currency} ${(Number(amountMinor || 0) / 100).toFixed(2)}`;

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

const render = (notification) => {
  const payload = notification.payload || {};
  const total = money(payload.totalPriceMinor, payload.currency);
  const greeting = `Dear ${payload.customerName || 'traveller'},`;
  const common = `\n\nBooking reference: ${payload.reference}\nTour: ${payload.tourName}\nDeparture: ${payload.departureDate}\nTravellers: ${payload.partySize}\nTotal: ${total}`;

  switch (notification.type) {
    case 'booking.created':
      return {
        subject: `Booking received: ${payload.tourName}`,
        text: `${greeting}\n\nYour booking has been received.${common}\n\nYour places are held until ${
          payload.holdExpiresAt || 'the payment window closes'
        }. Complete payment to confirm your booking.\n\nIf you did not make this booking, contact support.`,
      };
    case 'booking.confirmed':
      return {
        subject: `Booking confirmed: ${payload.tourName}`,
        text: `${greeting}\n\nYour booking is confirmed.${common}\n\nWe look forward to seeing you.\n\nIf you did not make this booking, contact support.`,
      };
    case 'booking.cancelled':
      return {
        subject: `Booking cancelled: ${payload.tourName}`,
        text: `${greeting}\n\nYour booking has been cancelled.${common}\n\nReason: ${
          payload.cancellationReason || 'Not provided'
        }\nRefund status: ${
          payload.refundAmountMinor > 0 ? `${money(payload.refundAmountMinor, payload.currency)} eligible` : 'No refund due'
        }\n\nIf you have questions, contact support.`,
      };
    case 'booking.reminder':
      return {
        subject: `Trip reminder: ${payload.tourName}`,
        text: `${greeting}\n\nYour trip is coming up.${common}\n\nPlease have your booking reference ready when you meet your guide.\n\nIf you have questions, contact support.`,
      };
    case 'booking.review_request':
      return {
        subject: `How was your trip: ${payload.tourName}?`,
        text: `${greeting}\n\nWe hope you enjoyed your trip.${common}\n\nLeave a review: ${payload.reviewUrl}\n\nYour feedback helps future travellers and the local guides.`,
      };
    case 'booking.refunded':
      return {
        subject: `Refund processed: ${payload.tourName}`,
        text: `${greeting}\n\nA refund of ${money(
          payload.refundAmountMinor,
          payload.currency
        )} has been processed.${common}\n\nIt may take several business days to appear on your statement.\n\nIf you have questions, contact support.`,
      };
    default:
      return {
        subject: 'Booking update',
        text: `${greeting}\n\nThere is an update to your booking.${common}`,
      };
  }
};

const enqueue = async (notification) => {
  const now = new Date();
  try {
    return await Notification.findOneAndUpdate(
      { dedupeKey: notification.dedupeKey },
      {
        $setOnInsert: {
          ...notification,
          maxAttempts: config.notifications.maxAttempts,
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

const enqueueBookingNotification = async (bookingId, type, metadata = {}) => {
  const booking = await Booking.findById(bookingId).populate('user', 'username email').populate('tour', 'name slug');
  if (!booking || !booking.user || !booking.user.email) {
    logger.warn(`Skipping ${type} notification for booking ${bookingId}: no recipient email`);
    return null;
  }

  return enqueue({
    type,
    channel: 'email',
    recipient: booking.user.email,
    template: type,
    payload: { ...bookingPayload(booking), ...metadata },
    dedupeKey: `booking:${booking._id}:${type}`,
    booking: booking._id,
    user: booking.user._id,
  });
};

const enqueueRefundNotification = async (refundId) => {
  const refund = await Refund.findById(refundId)
    .populate('user', 'username email')
    .populate({ path: 'booking', populate: { path: 'tour', select: 'name slug' } });
  if (!refund || !refund.user || !refund.user.email || !refund.booking) {
    logger.warn(`Skipping refund notification for refund ${refundId}: no recipient email`);
    return null;
  }

  const payload = {
    ...bookingPayload(refund.booking),
    customerName: refund.user.username || refund.user.email,
    refundReference: refund.reference,
    refundAmountMinor: refund.amountMinor,
  };
  return enqueue({
    type: 'booking.refunded',
    channel: 'email',
    recipient: refund.user.email,
    template: 'booking.refunded',
    payload,
    dedupeKey: `refund:${refund._id}:succeeded`,
    booking: refund.booking._id,
    user: refund.user._id,
  });
};

const enqueueDueBookingNotifications = async ({
  now = new Date(),
  reminderHours = config.notifications.reminderHoursBeforeDeparture,
  reviewDelayHours = config.notifications.reviewRequestDelayHours,
  limit = config.notifications.batchSize,
} = {}) => {
  const reminderCutoff = new Date(now.getTime() + reminderHours * 60 * 60 * 1000);
  const reminders = await Booking.find({
    status: 'confirmed',
    reminderSentAt: null,
    departureDate: { $gte: now, $lte: reminderCutoff },
  })
    .select('_id')
    .limit(limit);

  let reminderCount = 0;
  await reminders.reduce(
    (promise, booking) =>
      promise.then(async () => {
        try {
          const notification = await enqueueBookingNotification(booking._id, 'booking.reminder');
          if (notification) {
            await Booking.updateOne({ _id: booking._id, reminderSentAt: null }, { $set: { reminderSentAt: now } });
            reminderCount += 1;
          }
        } catch (error) {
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

  let reviewCount = 0;
  await reviews.reduce(
    (promise, booking) =>
      promise.then(async () => {
        try {
          const notification = await enqueueBookingNotification(booking._id, 'booking.review_request');
          if (notification) {
            await Booking.updateOne({ _id: booking._id, reviewRequestedAt: null }, { $set: { reviewRequestedAt: now } });
            reviewCount += 1;
          }
        } catch (error) {
          logger.warn(`Unable to enqueue review request for booking ${booking._id}: ${error.message}`);
        }
      }),
    Promise.resolve()
  );

  return { reminders: reminderCount, reviewRequests: reviewCount };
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

const processOne = async () => {
  const lockId = crypto.randomUUID();
  const notification = await claimNext(lockId);
  if (!notification) return null;

  try {
    const rendered = render(notification);
    await emailService.sendEmail(notification.recipient, rendered.subject, rendered.text);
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

const processPending = async (limit = config.notifications.batchSize) => {
  await recoverStaleLocks();
  const result = { sent: 0, retry: 0, failed: 0, processed: 0 };
  for (let index = 0; index < limit; index += 1) {
    const outcome = await processOne();
    if (!outcome) break;
    result[outcome] += 1;
    result.processed += 1;
  }
  return result;
};

module.exports = {
  enqueue,
  enqueueBookingNotification,
  enqueueRefundNotification,
  enqueueDueBookingNotifications,
  recoverStaleLocks,
  processPending,
  render,
};
