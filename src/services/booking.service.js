/* eslint-disable no-param-reassign, no-await-in-loop, no-continue, no-restricted-syntax */
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { PRODUCT_TIMEZONE, isDateKeyBeforeToday } = require('../utils/productTime');
const { hashIdempotencyKey } = require('../utils/idempotencyKey');
const { withTransaction } = require('../utils/transaction');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
const {
  BOOKING_TRANSITIONS,
  CAPACITY_HOLDING_STATUSES,
  PAID_PAYMENT_STATUSES,
  canTransition,
} = require('../config/bookingState');
const { Booking, DepositSchedule, Payment, Tour, TourDeparture } = require('../models');
const softDeleteService = require('./softDelete.service');
const paymentService = require('./payment.service');
const notificationService = require('./notification.service');
const promoCodeService = require('./promoCode.service');
const giftCardService = require('./giftCard.service');
const depositScheduleService = require('./depositSchedule.service');
const ledgerService = require('./ledger.service');
const outboundWebhookService = require('./outboundWebhook.service');

const HOLD_MS = config.booking.holdMinutes * 60 * 1000;

const normalizeDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid departure date', true, '', 'INVALID_DEPARTURE');
  date.setUTCHours(0, 0, 0, 0);
  return date;
};

const dateKey = (value) => normalizeDate(value).toISOString().slice(0, 10);

const isAdmin = (actor) => actor.role === 'admin';

const bookingEventData = (booking) => ({
  bookingId: String(booking._id),
  userId: booking.user ? String(booking.user) : null,
  tourId: booking.tour ? String(booking.tour) : null,
  status: booking.status,
  departureDate: booking.departureDate instanceof Date ? booking.departureDate.toISOString() : booking.departureDate,
  partySize: booking.partySize,
  totalPriceMinor: booking.totalPriceMinor,
  currency: booking.currency,
  reason: booking.cancellationReason || null,
});

const populateBooking = (query) =>
  query.populate([
    { path: 'tour', select: 'name slug currency price maxGroupSize' },
    { path: 'user', select: 'username email' },
  ]);

const getOwnedBooking = async (actor, bookingId) => {
  const booking = await populateBooking(Booking.findById(bookingId));
  if (!booking) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
  const ownerId = booking.user && (booking.user._id || booking.user);
  if (ownerId.toString() !== actor.id.toString() && !isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this booking', true, '', 'FORBIDDEN');
  }
  return booking;
};

const ensureDeparture = async (tour, date) => {
  const find = () => TourDeparture.findOne({ tour: tour._id, date });
  let departure = await find();
  if (departure) return departure;

  try {
    departure = await TourDeparture.create({
      tour: tour._id,
      date,
      capacity: tour.maxGroupSize,
      remaining: tour.maxGroupSize,
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    departure = await find();
  }
  return departure;
};

const reserveCapacity = async (departure, partySize, session = null) => {
  const reserved = await TourDeparture.findOneAndUpdate(
    { _id: departure._id, remaining: { $gte: partySize } },
    { $inc: { remaining: -partySize } },
    { returnDocument: 'after', ...(session && { session }) }
  );
  if (!reserved) {
    throw new ApiError(httpStatus.CONFLICT, 'Not enough places remain on this departure', true, '', 'BOOKING_SOLD_OUT');
  }
  return reserved;
};

const releaseCapacity = async (booking, session) => {
  // The capacity guard prevents any accidental release beyond the departure's
  // original capacity. The caller must have claimed capacityReleasedAt first.
  const updated = await TourDeparture.updateOne(
    {
      tour: booking.tour._id || booking.tour,
      date: booking.departureDate,
      $expr: { $lte: ['$remaining', { $subtract: ['$capacity', booking.partySize] }] },
    },
    { $inc: { remaining: booking.partySize } },
    { session }
  );
  if (!updated.matchedCount) {
    throw new Error(`Unable to release ${booking.partySize} places for booking ${booking._id}`);
  }
};

const cancellationRefundFields = (booking, now) => {
  const hoursUntilDeparture = (new Date(booking.departureDate).getTime() - now.getTime()) / (60 * 60 * 1000);
  const eligible = hoursUntilDeparture >= booking.cancellationPolicy.freeCancellationHours;
  const giftCardCreditMinor = booking.giftCardCreditMinor || 0;
  if (!['paid', 'deposit_paid', 'partially_refunded'].includes(booking.paymentStatus) && giftCardCreditMinor < 1) {
    return { refundStatus: 'none', refundAmountMinor: 0, giftCardRefundDueMinor: 0 };
  }
  let { paidAmountMinor } = booking;
  if (paidAmountMinor === null || paidAmountMinor === undefined) {
    paidAmountMinor = ['paid', 'partially_refunded'].includes(booking.paymentStatus) ? booking.totalPriceMinor : 0;
  }
  if (!eligible) {
    return { refundStatus: 'none', refundAmountMinor: 0, giftCardRefundDueMinor: 0 };
  }
  const totalTenderMinor = paidAmountMinor + giftCardCreditMinor;
  const refundAmountMinor = Math.min(
    totalTenderMinor,
    Math.round((booking.totalPriceMinor * booking.cancellationPolicy.refundPercentage) / 100)
  );
  return {
    refundStatus: 'pending',
    refundAmountMinor,
    giftCardRefundDueMinor: Math.min(giftCardCreditMinor, refundAmountMinor),
  };
};

const restoreGiftCardCreditAfterCancellation = async ({ booking, actor, requestId, session }) => {
  if (!booking.giftCardRefundDueMinor) return booking;
  const { restoredMinor } = await giftCardService.restoreGiftCardCreditForCancellation({
    booking,
    dueMinor: booking.giftCardRefundDueMinor,
    actor,
    requestId,
    session,
  });
  if (restoredMinor > 0) {
    await Booking.updateOne({ _id: booking._id }, { $inc: { giftCardRefundedMinor: restoredMinor } }, { session });
  }
  return paymentService.refreshBookingRefundState({ bookingId: booking._id, session });
};

const auditBooking = (booking, action, actor, requestId, metadata = {}) =>
  softDeleteService
    .recordAudit({
      action,
      resourceType: 'booking',
      resourceId: booking._id,
      actor: actor ? { id: actor.id, role: actor.role } : null,
      requestId,
      metadata: { tour: booking.tour, departureDate: booking.departureDate, partySize: booking.partySize, ...metadata },
    })
    .catch((error) => logger.warn(`Unable to write booking audit event: ${error.message}`));

const createBooking = async (actor, payload, requestId, idempotencyKey = null) => {
  const scopedIdempotencyKey = hashIdempotencyKey(idempotencyKey);
  if (scopedIdempotencyKey) {
    const existing = await Booking.findOne({ user: actor.id, idempotencyKey: scopedIdempotencyKey });
    if (existing) return populateBooking(Booking.findById(existing._id));
  }

  const tour = await Tour.findById(payload.tour);
  if (!tour) throw new ApiError(httpStatus.NOT_FOUND, 'Tour not found', true, '', 'TOUR_NOT_FOUND');

  const departureDate = normalizeDate(payload.departureDate);
  const requestedDateKey = dateKey(departureDate);
  if (isDateKeyBeforeToday(requestedDateKey)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Departure date must be today or later in ${PRODUCT_TIMEZONE}`,
      true,
      '',
      'DEPARTURE_IN_PAST'
    );
  }
  const allowed = (tour.startDates || []).some((date) => dateKey(date) === requestedDateKey);
  if (!allowed) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Departure date is not one of the tour start dates',
      true,
      '',
      'INVALID_DEPARTURE'
    );
  }

  const partySize = Number(payload.partySize);
  if (!Number.isInteger(partySize) || partySize < 1) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'partySize must be a positive integer', true, '', 'INVALID_PARTY_SIZE');
  }
  if (partySize > tour.maxGroupSize) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `This tour allows at most ${tour.maxGroupSize} travellers`,
      true,
      '',
      'BOOKING_CAPACITY_EXCEEDED'
    );
  }

  const unitPrice = tour.priceDiscount != null ? tour.priceDiscount : tour.price;
  if (!Number.isFinite(unitPrice) || unitPrice < 0) {
    throw new ApiError(httpStatus.CONFLICT, 'Tour price is not configured', true, '', 'PRICE_NOT_CONFIGURED');
  }

  const unitPriceMinor = Math.round(unitPrice * 100);
  const subtotalMinor = unitPriceMinor * partySize;
  const currency = tour.currency || 'USD';
  let promoQuote = null;
  let promoDiscountMinor = 0;
  if (payload.promoCode) {
    promoQuote = await promoCodeService.quotePromo({
      code: payload.promoCode,
      userId: actor.id,
      subtotalMinor,
      currency,
      tourId: tour._id,
    });
    promoDiscountMinor = promoQuote.discountMinor;
  }
  const totalPriceMinor = subtotalMinor - promoDiscountMinor;

  const departure = await ensureDeparture(tour, departureDate);
  let booking;
  let schedule;
  let remainingAfter;

  try {
    await withTransaction(async (session) => {
      const reserved = await reserveCapacity(departure, partySize, session);
      const [created] = await Booking.create(
        [
          {
            user: actor.id,
            tour: tour._id,
            departureDate,
            partySize,
            unitPriceMinor,
            subtotalMinor,
            promoDiscountMinor,
            giftCardCreditMinor: 0,
            amountDueMinor: totalPriceMinor,
            paidAmountMinor: 0,
            totalPriceMinor,
            currency,
            status: 'pending',
            paymentStatus: 'unpaid',
            holdExpiresAt: new Date(Date.now() + HOLD_MS),
            cancellationPolicy: {
              freeCancellationHours: config.booking.freeCancellationHours,
              refundPercentage: config.booking.refundPercentage,
            },
            notes: payload.notes,
            idempotencyKey: scopedIdempotencyKey,
          },
        ],
        { session, ordered: true }
      );
      booking = created;
      remainingAfter = reserved.remaining;
    });

    if (promoQuote) {
      await promoCodeService.reservePromoForBooking({
        booking,
        code: payload.promoCode,
        discountMinor: promoDiscountMinor,
      });
      booking = await Booking.findById(booking._id);
    }
    if (payload.depositPercentage && totalPriceMinor > 1) {
      schedule = await depositScheduleService.createSchedule({
        booking,
        depositPercentage: payload.depositPercentage,
        balanceDueAt: payload.balanceDueAt || null,
        actor,
        requestId,
      });
      booking = await Booking.findById(booking._id);
    }
    if (payload.giftCardCode) {
      const redeemed = await giftCardService.redeemForBooking({
        bookingId: booking._id,
        code: payload.giftCardCode,
        actor,
        requestId,
      });
      booking = redeemed.booking;
    }
    if (booking.amountDueMinor === 0 && booking.paymentStatus !== 'paid') {
      const now = new Date();
      const wasPending = booking.status === 'pending';
      const claimed = await Booking.findOneAndUpdate(
        { _id: booking._id, status: booking.status },
        {
          $set: {
            paymentStatus: 'paid',
            paidAt: booking.paidAt || now,
            fullyPaidAt: now,
            ...(wasPending && {
              status: 'confirmed',
              confirmedAt: now,
              holdExpiresAt: null,
            }),
          },
        },
        { returnDocument: 'after' }
      );
      if (claimed) {
        booking = claimed;
        await promoCodeService.markPromoApplied(booking).catch(() => {});
        if (booking.promoDiscountMinor > 0) {
          await ledgerService.recordPromoDiscount(booking, actor).catch(() => {});
        }
        if (wasPending) {
          await auditBooking(booking, 'booking.confirmed', actor, requestId, { source: 'zero_total' });
        }
      } else {
        booking = await Booking.findById(booking._id);
      }
    }

    await auditBooking(booking, 'booking.created', actor, requestId, {
      remainingAfter,
      promoDiscountMinor,
      totalPriceMinor,
      giftCardCreditMinor: booking.giftCardCreditMinor,
    });
    await notificationService
      .enqueueBookingNotification(booking._id, 'booking.created')
      .catch((error) => logger.warn(`Unable to enqueue booking-created notification: ${error.message}`));
    if (booking.paymentStatus === 'paid') {
      await notificationService
        .enqueueBookingNotification(booking._id, 'booking.confirmed')
        .catch((error) => logger.warn(`Unable to enqueue booking-confirmed notification: ${error.message}`));
    }
    await outboundWebhookService.emitEventSafe({ type: 'booking.created', data: bookingEventData(booking) });
    return populateBooking(Booking.findById(booking._id));
  } catch (error) {
    if (schedule) await DepositSchedule.deleteOne({ _id: schedule._id }).catch(() => {});
    if (booking) {
      await promoCodeService.releasePromoForBooking(booking).catch(() => {});
      await withTransaction(async (session) => {
        const deleted = await Booking.findOneAndDelete({ _id: booking._id, capacityReleasedAt: null }, { session });
        if (!deleted) return;
        await releaseCapacity(deleted, session);
      }).catch((rollbackError) => {
        logger.error(`Unable to roll back booking ${booking._id} after creation failure`, {
          stack: rollbackError.stack,
        });
      });
    }
    if (scopedIdempotencyKey && error.code === 11000) {
      const existing = await Booking.findOne({ user: actor.id, idempotencyKey: scopedIdempotencyKey });
      if (existing) return populateBooking(Booking.findById(existing._id));
    }
    throw error;
  }
};

const listBookings = async (actor, filter, options) => {
  const query = { ...filter };
  if (!isAdmin(actor)) query.user = actor.id;
  const result = await Booking.paginate(query, { ...options, populate: 'tour' });
  return result;
};

const getBooking = (actor, bookingId) => getOwnedBooking(actor, bookingId);

const statusesLeadingTo = (target) => Object.keys(BOOKING_TRANSITIONS).filter((status) => canTransition(status, target));

const cancelBooking = async (actor, bookingId, reason, requestId) => {
  await getOwnedBooking(actor, bookingId);
  const now = new Date();
  const booking = await withTransaction(async (session) => {
    const current = await Booking.findById(bookingId).session(session);
    if (!current) {
      throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
    }
    if (!canTransition(current.status, 'cancelled') || current.capacityReleasedAt) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Booking cannot be cancelled from ${current.status}`,
        true,
        '',
        'BOOKING_INVALID_TRANSITION'
      );
    }

    let claimed = await Booking.findOneAndUpdate(
      {
        _id: bookingId,
        status: { $in: statusesLeadingTo('cancelled') },
        capacityReleasedAt: null,
      },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancellationReason: reason || 'Cancelled by user',
          holdExpiresAt: null,
          capacityReleasedAt: now,
          ...cancellationRefundFields(current, now),
        },
      },
      { session, returnDocument: 'after' }
    );
    if (!claimed) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Booking cannot be cancelled from ${current.status}`,
        true,
        '',
        'BOOKING_INVALID_TRANSITION'
      );
    }
    await releaseCapacity(claimed, session);
    claimed = await restoreGiftCardCreditAfterCancellation({ booking: claimed, actor, requestId, session });
    return claimed;
  });

  await paymentService.cancelActivePaymentsForBooking(booking, actor, requestId);
  await depositScheduleService.cancelForBooking({ bookingId: booking._id, actor, requestId }).catch(() => {});
  await promoCodeService.releasePromoForBooking(booking).catch(() => {});

  await auditBooking(booking, 'booking.cancelled', actor, requestId, { reason: booking.cancellationReason });

  if (booking.refundAmountMinor > 0 && booking.refundStatus === 'pending') {
    try {
      await paymentService.refundForCancellation(booking, actor, requestId);
    } catch (error) {
      logger.warn(`Unable to start refund for booking ${booking._id}: ${error.message}`);
    }
  }

  await notificationService
    .enqueueBookingNotification(booking._id, 'booking.cancelled')
    .catch((error) => logger.warn(`Unable to enqueue booking-cancelled notification: ${error.message}`));
  await outboundWebhookService.emitEventSafe({ type: 'booking.cancelled', data: bookingEventData(booking) });
  return populateBooking(Booking.findById(booking._id));
};

const confirmBooking = async (actor, bookingId, requestId) => {
  const now = new Date();
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
  if (booking.status === 'confirmed') return populateBooking(Booking.findById(booking._id));
  if (!canTransition(booking.status, 'confirmed')) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Booking cannot be confirmed from ${booking.status}`,
      true,
      '',
      'BOOKING_INVALID_TRANSITION'
    );
  }

  if (
    booking.status === 'pending' &&
    booking.holdExpiresAt &&
    new Date(booking.holdExpiresAt).getTime() <= now.getTime() &&
    !PAID_PAYMENT_STATUSES.includes(booking.paymentStatus)
  ) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'The booking hold has expired; create a new booking',
      true,
      '',
      'BOOKING_HOLD_EXPIRED'
    );
  }

  const filter = { _id: bookingId, status: 'pending' };
  if (!PAID_PAYMENT_STATUSES.includes(booking.paymentStatus)) {
    filter.$or = [{ holdExpiresAt: null }, { holdExpiresAt: { $gt: now } }];
  }
  const claimed = await Booking.findOneAndUpdate(
    filter,
    { $set: { status: 'confirmed', confirmedAt: now, holdExpiresAt: null } },
    { returnDocument: 'after' }
  );
  if (!claimed) {
    const current = await Booking.findById(bookingId);
    if (!current) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
    if (current.status === 'confirmed') return populateBooking(Booking.findById(current._id));
    if (
      current.status === 'pending' &&
      current.holdExpiresAt &&
      new Date(current.holdExpiresAt).getTime() <= now.getTime() &&
      !PAID_PAYMENT_STATUSES.includes(current.paymentStatus)
    ) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'The booking hold has expired; create a new booking',
        true,
        '',
        'BOOKING_HOLD_EXPIRED'
      );
    }
    throw new ApiError(
      httpStatus.CONFLICT,
      `Booking cannot be confirmed from ${current.status}`,
      true,
      '',
      'BOOKING_INVALID_TRANSITION'
    );
  }
  await auditBooking(claimed, 'booking.confirmed', actor, requestId);
  await notificationService
    .enqueueBookingNotification(claimed._id, 'booking.confirmed')
    .catch((error) => logger.warn(`Unable to enqueue booking-confirmed notification: ${error.message}`));
  await outboundWebhookService.emitEventSafe({ type: 'booking.confirmed', data: bookingEventData(claimed) });
  return populateBooking(Booking.findById(claimed._id));
};

const completeBooking = async (actor, bookingId, requestId) => {
  const now = new Date();
  const booking = await Booking.findOneAndUpdate(
    { _id: bookingId, status: { $in: statusesLeadingTo('completed') } },
    { $set: { status: 'completed', completedAt: now } },
    { returnDocument: 'after' }
  );
  if (!booking) {
    const current = await Booking.findById(bookingId).select('_id').lean();
    if (!current) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only confirmed bookings can be completed',
      true,
      '',
      'BOOKING_INVALID_TRANSITION'
    );
  }
  await auditBooking(booking, 'booking.completed', actor, requestId);
  await outboundWebhookService.emitEventSafe({ type: 'booking.completed', data: bookingEventData(booking) });
  return populateBooking(Booking.findById(booking._id));
};

const markNoShow = async (actor, bookingId, requestId) => {
  const booking = await Booking.findOneAndUpdate(
    { _id: bookingId, status: { $in: statusesLeadingTo('no-show') } },
    { $set: { status: 'no-show' } },
    { returnDocument: 'after' }
  );
  if (!booking) {
    const current = await Booking.findById(bookingId).select('_id').lean();
    if (!current) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
    throw new ApiError(
      httpStatus.CONFLICT,
      'Only confirmed bookings can be marked no-show',
      true,
      '',
      'BOOKING_INVALID_TRANSITION'
    );
  }
  await auditBooking(booking, 'booking.no_show', actor, requestId);
  await outboundWebhookService.emitEventSafe({ type: 'booking.no_show', data: bookingEventData(booking) });
  return populateBooking(Booking.findById(booking._id));
};

const expireHoldsDetailed = async (limit = 100, now = new Date()) => {
  const expired = await Booking.find({
    status: 'pending',
    holdExpiresAt: { $lte: now },
    capacityReleasedAt: null,
  }).limit(limit);
  const stats = { checked: expired.length, expired: 0, succeeded: 0, failed: 0, stale: 0 };

  for (const candidate of expired) {
    assertLeaseWritable();
    let expiredBooking;
    try {
      expiredBooking = await withTransaction(async (session) => {
        // A provider may already have settled a payment while the booking's
        // denormalized paymentStatus is still catching up. Do not cancel it.
        const settledPayment = await Payment.exists({
          booking: candidate._id,
          status: { $in: ['succeeded', 'partially_refunded', 'refunded'] },
        }).session(session);
        if (settledPayment) return null;

        const current = await Booking.findById(candidate._id).session(session);
        if (!current) return null;
        let claimed = await Booking.findOneAndUpdate(
          {
            _id: candidate._id,
            status: 'pending',
            holdExpiresAt: { $lte: now },
            paymentStatus: { $nin: PAID_PAYMENT_STATUSES },
            capacityReleasedAt: null,
          },
          {
            $set: {
              status: 'cancelled',
              cancelledAt: now,
              cancellationReason: 'Hold expired before confirmation',
              holdExpiresAt: null,
              capacityReleasedAt: now,
              ...cancellationRefundFields(current, now),
            },
          },
          { session, returnDocument: 'after' }
        );
        if (!claimed) return null;

        // Expiry, capacity release, and gift-card credit return share this
        // transaction. A failure rolls all three back, leaving the booking
        // pending and retryable rather than marking capacity as released.
        await releaseCapacity(claimed, session);
        claimed = await restoreGiftCardCreditAfterCancellation({
          booking: claimed,
          actor: null,
          requestId: 'job:expire-booking-holds',
          session,
        });
        return claimed;
      });
    } catch (error) {
      stats.failed += 1;
      logger.warn(`Unable to expire booking ${candidate._id}: ${error.message}`);
      continue;
    }
    if (!expiredBooking) {
      stats.stale += 1;
      continue;
    }

    stats.expired += 1;
    let cleanupFailed = false;
    const cleanup = async (label, operation) => {
      try {
        await operation();
      } catch (error) {
        cleanupFailed = true;
        logger.warn(`Unable to ${label} for expired booking ${expiredBooking._id}: ${error.message}`);
      }
    };

    await cleanup('cancel deposit schedule', () =>
      depositScheduleService.cancelForBooking({ bookingId: expiredBooking._id, requestId: 'job:expire-booking-holds' })
    );
    await cleanup('release promo', () => promoCodeService.releasePromoForBooking(expiredBooking));
    await cleanup('cancel active payments', () =>
      paymentService.cancelActivePaymentsForBooking(expiredBooking, null, 'job:expire-booking-holds')
    );
    await cleanup('audit expiry', () => auditBooking(expiredBooking, 'booking.expired', null, 'job:expire-booking-holds'));
    await cleanup('enqueue hold-expiry notification', () =>
      notificationService.enqueueBookingNotification(expiredBooking._id, 'booking.cancelled', { holdExpired: true })
    );

    if (cleanupFailed) stats.failed += 1;
    else stats.succeeded += 1;
  }
  return stats;
};

const expireHolds = async (limit = 100) => (await expireHoldsDetailed(limit)).expired;

const checkCapacityInvariants = async () => {
  const [departures, reservations] = await Promise.all([
    TourDeparture.find().select('tour date capacity remaining').lean(),
    Booking.aggregate([
      { $match: { status: { $in: CAPACITY_HOLDING_STATUSES } } },
      {
        $group: {
          _id: {
            tour: '$tour',
            date: { $dateToString: { format: '%Y-%m-%d', date: '$departureDate' } },
          },
          reserved: { $sum: '$partySize' },
        },
      },
    ]),
  ]);
  const reservedByDeparture = new Map(reservations.map((entry) => [`${entry._id.tour}:${entry._id.date}`, entry.reserved]));
  const discrepancies = departures
    .map((departure) => {
      const reserved = reservedByDeparture.get(`${departure.tour}:${dateKey(departure.date)}`) || 0;
      return {
        departureId: departure._id,
        tour: departure.tour,
        date: departure.date,
        capacity: departure.capacity,
        remaining: departure.remaining,
        reserved,
        expectedRemaining: departure.capacity - reserved,
      };
    })
    .filter((entry) => entry.remaining !== entry.expectedRemaining || entry.expectedRemaining < 0);

  return {
    ok: discrepancies.length === 0,
    departuresChecked: departures.length,
    discrepancies,
  };
};

const getAvailability = async (tourId, date) => {
  const tour = await Tour.findById(tourId);
  if (!tour) throw new ApiError(httpStatus.NOT_FOUND, 'Tour not found', true, '', 'TOUR_NOT_FOUND');

  const dates = date ? [normalizeDate(date)] : (tour.startDates || []).map(normalizeDate);
  if (date && !(tour.startDates || []).some((start) => dateKey(start) === dateKey(dates[0]))) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'Departure date is not one of the tour start dates',
      true,
      '',
      'INVALID_DEPARTURE'
    );
  }

  const departures = await TourDeparture.find({ tour: tour._id, date: { $in: dates } });
  const byDate = new Map(departures.map((departure) => [dateKey(departure.date), departure]));
  return dates.map((departureDate) => {
    const departure = byDate.get(dateKey(departureDate));
    return {
      departureDate,
      capacity: departure ? departure.capacity : tour.maxGroupSize,
      remaining: departure ? departure.remaining : tour.maxGroupSize,
      booked: departure ? departure.capacity - departure.remaining : 0,
      currency: tour.currency || 'USD',
    };
  });
};

module.exports = {
  createBooking,
  listBookings,
  getBooking,
  cancelBooking,
  confirmBooking,
  completeBooking,
  markNoShow,
  expireHolds,
  expireHoldsDetailed,
  getAvailability,
  checkCapacityInvariants,
};
