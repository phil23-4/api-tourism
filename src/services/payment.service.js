/* eslint-disable no-param-reassign, no-use-before-define, no-await-in-loop, no-restricted-syntax, no-continue */
const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const logger = require('../config/logger');
const ApiError = require('../utils/ApiError');
const { withTransaction } = require('../utils/transaction');
const { hashIdempotencyKey } = require('../utils/idempotencyKey');
const { assertLeaseWritable } = require('../utils/jobLeaseContext');
const { isAmbiguousProviderError } = require('../utils/providerOutcome');
const { Booking, DepositSchedule, Payment, Payout, Refund, User } = require('../models');
const softDeleteService = require('./softDelete.service');
const ledgerService = require('./ledger.service');
const notificationService = require('./notification.service');
const promoCodeService = require('./promoCode.service');
const depositScheduleService = require('./depositSchedule.service');
const invoiceService = require('./invoice.service');
const financialIntegrityService = require('./financialIntegrity.service');
const providers = require('./payments');
const outboundWebhookService = require('./outboundWebhook.service');

const HOLD_MS = config.payments.holdMinutes * 60 * 1000;
const ACTIVE_STATUSES = ['requires_payment', 'requires_action', 'processing', 'requires_capture'];
const REFUNDABLE_STATUSES = ['succeeded', 'partially_refunded'];

const isAdmin = (actor) => Boolean(actor && actor.role === 'admin');

const paymentEventData = (payment) => ({
  paymentId: String(payment._id),
  bookingId: payment.booking ? String(payment.booking) : null,
  userId: payment.user ? String(payment.user) : null,
  provider: payment.provider,
  status: payment.status,
  amountMinor: payment.amountMinor,
  currency: payment.currency,
  failureCode: payment.failureCode || null,
});

const bookingAmountDue = (booking) => {
  if (booking.amountDueMinor !== null && booking.amountDueMinor !== undefined) return booking.amountDueMinor;
  return Math.max(0, booking.totalPriceMinor - (booking.giftCardCreditMinor || 0));
};

const bookingPaidAmount = (booking) => {
  if (booking.paidAmountMinor !== null && booking.paidAmountMinor !== undefined) return booking.paidAmountMinor;
  return ['paid', 'partially_refunded', 'refunded'].includes(booking.paymentStatus) ? booking.totalPriceMinor : 0;
};

const audit = (action, resourceType, resourceId, actor, requestId, metadata = {}) =>
  softDeleteService
    .recordAudit({
      action,
      resourceType,
      resourceId,
      actor: actor ? { id: actor.id, role: actor.role } : null,
      requestId,
      metadata,
    })
    .catch((error) => logger.warn(`Unable to write ${action} audit event: ${error.message}`));

const auditPayment = (payment, action, actor, requestId, metadata = {}) =>
  audit(action, 'payment', payment._id, actor, requestId, {
    booking: payment.booking,
    provider: payment.provider,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    ...metadata,
  });

const auditBooking = (booking, action, actor, requestId, metadata = {}) =>
  audit(action, 'booking', booking._id, actor, requestId, {
    payment: booking.latestPayment,
    ...metadata,
  });

const assertProviderConfigured = (provider) => {
  if (!providers.isConfigured(provider)) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      `${provider} is not configured`,
      true,
      '',
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    );
  }
};

const assertCurrencySupported = (provider, currency) => {
  if (!providers.supportsCurrency(provider, currency)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `${provider} does not support ${currency} payments`,
      true,
      '',
      'PAYMENT_CURRENCY_UNSUPPORTED'
    );
  }
};

const assertMethodSupported = (provider, method) => {
  if (!providers.isValidMethod(provider, method)) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `${provider} does not support the ${method} payment method`,
      true,
      '',
      'PAYMENT_METHOD_UNSUPPORTED'
    );
  }
};

const populatePayment = (query) =>
  query.populate([
    { path: 'booking', select: 'status paymentStatus totalPriceMinor currency departureDate partySize tour' },
    { path: 'user', select: 'username email' },
  ]);

const getOwnedPayment = async (actor, paymentId) => {
  const payment = await populatePayment(Payment.findById(paymentId));
  if (!payment) throw new ApiError(httpStatus.NOT_FOUND, 'Payment not found', true, '', 'PAYMENT_NOT_FOUND');
  const ownerId = payment.user && (payment.user._id || payment.user);
  if (!isAdmin(actor) && (!ownerId || ownerId.toString() !== actor.id.toString())) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this payment', true, '', 'FORBIDDEN');
  }
  return payment;
};

const findBookingForPayment = async (bookingId) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
  return booking;
};

const assertBookingPayable = (booking) => {
  if (!['pending', 'confirmed'].includes(booking.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Booking cannot be paid from ${booking.status}`,
      true,
      '',
      'BOOKING_NOT_PAYABLE'
    );
  }
  if (['paid', 'partially_refunded', 'refunded'].includes(booking.paymentStatus)) {
    throw new ApiError(httpStatus.CONFLICT, 'Booking is already paid', true, '', 'BOOKING_ALREADY_PAID');
  }
  if (bookingPaidAmount(booking) >= bookingAmountDue(booking)) {
    throw new ApiError(httpStatus.CONFLICT, 'Booking is already paid', true, '', 'BOOKING_ALREADY_PAID');
  }
  if (booking.status === 'pending' && booking.holdExpiresAt && new Date(booking.holdExpiresAt).getTime() <= Date.now()) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'The booking hold has expired; create a new booking',
      true,
      '',
      'BOOKING_HOLD_EXPIRED'
    );
  }
};

const completePaymentInitiation = async ({ payment, booking, result, actor, requestId }) => {
  const immediateSuccess = result.status === 'succeeded';
  payment.providerPaymentId = result.providerPaymentId || null;
  payment.providerChargeId = result.providerChargeId || null;
  payment.providerReference = result.providerReference || payment.reference;
  payment.providerStatus = result.providerStatus || null;
  payment.status = immediateSuccess ? 'processing' : result.status || 'requires_action';
  payment.pollUrl = result.pollUrl || null;
  payment.redirectUrl = result.redirectUrl || null;
  payment.instructions = result.instructions || null;
  payment.authorizationCode = result.authorizationCode || null;
  payment.authorizationExpires = result.authorizationExpires || null;
  payment.lastSyncedAt = new Date();
  await payment.save();

  const paymentStarted = { paymentStatus: 'requires_payment', latestPayment: payment._id };
  let updatedBooking = await Booking.findOneAndUpdate(
    { _id: booking._id, status: 'pending' },
    { $set: paymentStarted, $max: { holdExpiresAt: new Date(Date.now() + HOLD_MS) } },
    { returnDocument: 'after' }
  );
  if (!updatedBooking) {
    updatedBooking = await Booking.findOneAndUpdate(
      { _id: booking._id, status: 'confirmed' },
      { $set: paymentStarted },
      { returnDocument: 'after' }
    );
  }
  if (!updatedBooking && !immediateSuccess) {
    // A cancellation or completion won while the provider was creating the
    // payment. Do not resurrect or attach it to the booking.
    try {
      const paymentProvider = providers.getProvider(payment.provider);
      if (typeof paymentProvider.cancelPayment === 'function') await paymentProvider.cancelPayment(payment);
    } catch (error) {
      logger.warn(`Unable to cancel ${payment.provider} payment ${payment.reference}: ${error.message}`);
    }
    await markPaymentCancelled(payment, { providerStatus: 'cancelled' }, actor, requestId).catch(() => {});
    throw new ApiError(httpStatus.CONFLICT, 'Booking is no longer payable', true, '', 'BOOKING_NOT_PAYABLE');
  }

  await auditPayment(payment, 'payment.created', actor, requestId, {
    method: payment.method,
    providerPaymentId: payment.providerPaymentId,
  });

  let savedPayment = payment;
  if (immediateSuccess) {
    savedPayment = await markPaymentSucceeded(
      payment,
      {
        ...result,
        amountMinor: result.amountMinor || payment.amountMinor,
        amountReceivedMinor: result.amountReceivedMinor || payment.amountMinor,
      },
      actor,
      requestId
    );
  }
  return { payment: savedPayment, clientSecret: result.clientSecret || null };
};

const createPayment = async (actor, payload, requestId, idempotencyKey) => {
  const scopedIdempotencyKey = hashIdempotencyKey(idempotencyKey);
  if (scopedIdempotencyKey) {
    const prior = await Payment.findOne({ idempotencyActor: actor.id, idempotencyKey: scopedIdempotencyKey });
    if (prior && prior.status !== 'requires_reconciliation') return { payment: prior, clientSecret: null };
  }

  const booking = await findBookingForPayment(payload.booking);
  const bookingUserId = booking.user && (booking.user._id || booking.user);
  if (bookingUserId.toString() !== actor.id.toString() && !isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this booking', true, '', 'FORBIDDEN');
  }

  assertBookingPayable(booking);

  if (!Number.isInteger(booking.totalPriceMinor) || booking.totalPriceMinor < 1) {
    throw new ApiError(httpStatus.CONFLICT, 'Booking has no payable amount', true, '', 'PAYMENT_AMOUNT_INVALID');
  }

  const { provider } = payload;
  const method = payload.method || providers.defaultMethod(provider);
  assertProviderConfigured(provider);
  assertCurrencySupported(provider, booking.currency);
  assertMethodSupported(provider, method);

  if (providers.isMobileMoneyMethod(provider, method) && !payload.phone) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'A phone number is required for mobile money payments',
      true,
      '',
      'PAYMENT_PHONE_REQUIRED'
    );
  }

  let payment = await Payment.findOne({ booking: booking._id, active: true });
  if (payment) {
    if (payment.status !== 'requires_reconciliation' || payment.provider !== provider || payment.method !== method) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'A payment is already in progress for this booking',
        true,
        '',
        'PAYMENT_ALREADY_ACTIVE'
      );
    }
  } else {
    const schedule = await DepositSchedule.findOne({
      booking: booking._id,
      status: { $in: ['pending_deposit', 'deposit_paid'] },
    });
    let amountMinor;
    let purpose = 'full';
    if (schedule) {
      const installment = depositScheduleService.nextInstallment(schedule);
      if (!installment) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'The deposit schedule has no outstanding installment',
          true,
          '',
          'BOOKING_ALREADY_PAID'
        );
      }
      amountMinor = installment.amountMinor;
      purpose = installment.purpose;
    } else {
      amountMinor = bookingAmountDue(booking) - bookingPaidAmount(booking);
    }
    if (!Number.isInteger(amountMinor) || amountMinor < 1) {
      throw new ApiError(httpStatus.CONFLICT, 'Booking has no payable amount', true, '', 'PAYMENT_AMOUNT_INVALID');
    }

    const paymentId = new mongoose.Types.ObjectId();
    try {
      payment = await Payment.create({
        _id: paymentId,
        reference: `PAY-${paymentId.toHexString().slice(-12).toUpperCase()}`,
        booking: booking._id,
        user: bookingUserId,
        provider,
        method,
        currency: booking.currency,
        amountMinor,
        status: 'requires_payment',
        active: true,
        purpose,
        schedule: schedule ? schedule._id : null,
        captureMethod: provider === 'stripe' ? config.payments.stripe.captureMethod : 'automatic',
        idempotencyKey: scopedIdempotencyKey,
        idempotencyActor: scopedIdempotencyKey ? actor.id : null,
        providerIdempotencyKey: provider === 'stripe' ? `payment-intent:${paymentId}` : null,
        metadata: { returnUrl: payload.returnUrl || null, phone: payload.phone || null },
      });
    } catch (error) {
      if (error.code === 11000) {
        if (scopedIdempotencyKey) {
          const prior = await Payment.findOne({ idempotencyActor: actor.id, idempotencyKey: scopedIdempotencyKey });
          if (prior) return { payment: prior, clientSecret: null };
        }
        throw new ApiError(
          httpStatus.CONFLICT,
          'A payment is already in progress for this booking',
          true,
          '',
          'PAYMENT_ALREADY_ACTIVE'
        );
      }
      throw error;
    }
  }

  let user = actor;
  if (actor.role === 'admin' && bookingUserId.toString() !== actor.id.toString()) {
    user = await User.findById(bookingUserId).select('username email');
  } else {
    user = await User.findById(actor.id).select('username email');
  }

  let result;
  try {
    result = await providers.getProvider(provider).createPayment({
      payment,
      user,
      method,
      phone: payload.phone || (payment.metadata && payment.metadata.phone),
      returnUrl: payload.returnUrl || (payment.metadata && payment.metadata.returnUrl),
    });
  } catch (error) {
    if (isAmbiguousProviderError(error)) {
      payment.status = 'requires_reconciliation';
      payment.active = true;
      payment.failureCode = 'PROVIDER_OUTCOME_UNKNOWN';
      payment.failureMessage = String(error.message || 'Payment provider outcome is unknown').slice(0, 500);
      await payment.save();
      await auditPayment(payment, 'payment.requires_reconciliation', actor, requestId, { reason: 'provider_error' });
      throw new ApiError(
        httpStatus.BAD_GATEWAY,
        'Payment provider did not return a final outcome; retry the request or let reconciliation resolve it',
        true,
        '',
        'PAYMENT_PROVIDER_RECONCILIATION_REQUIRED'
      );
    }
    payment.status = 'failed';
    payment.active = false;
    payment.failedAt = new Date();
    payment.failureCode = error.errorCode || 'PAYMENT_PROVIDER_ERROR';
    payment.failureMessage = String(error.message || 'Unable to start payment').slice(0, 500);
    await payment.save();
    await auditPayment(payment, 'payment.failed', actor, requestId, { reason: 'provider_error' });
    if (error instanceof ApiError) throw error;
    logger.warn(`Unable to start ${provider} payment: ${error.message}`);
    throw new ApiError(httpStatus.BAD_GATEWAY, 'Unable to start the payment', true, '', 'PAYMENT_PROVIDER_ERROR');
  }

  return completePaymentInitiation({ payment, booking, result, actor, requestId });
};

const listPayments = async (actor, filter, options) => {
  const query = { ...filter };
  if (!isAdmin(actor)) query.user = actor.id;
  return Payment.paginate(query, { ...options, populate: 'booking' });
};

const getPayment = (actor, paymentId) => getOwnedPayment(actor, paymentId);

const syncPaymentBySystem = async (payment, actor, requestId) => {
  const provider = providers.getProvider(payment.provider);
  let result;
  if (
    payment.status === 'requires_reconciliation' &&
    payment.provider === 'stripe' &&
    !payment.providerPaymentId &&
    payment.providerIdempotencyKey
  ) {
    const user = await User.findById(payment.user).select('username email');
    try {
      result = await provider.createPayment({
        payment,
        user,
        method: payment.method,
        phone: payment.metadata && payment.metadata.phone,
        returnUrl: payment.metadata && payment.metadata.returnUrl,
      });
    } catch (error) {
      if (isAmbiguousProviderError(error)) {
        throw new ApiError(
          httpStatus.BAD_GATEWAY,
          'The payment provider still has not returned a final outcome',
          true,
          '',
          'PAYMENT_PROVIDER_RECONCILIATION_REQUIRED'
        );
      }
      return markPaymentFailed(
        payment,
        {
          failureCode: error.errorCode || 'PAYMENT_PROVIDER_ERROR',
          failureMessage: error.message,
        },
        actor,
        requestId
      );
    }
    const booking = await findBookingForPayment(payment.booking);
    const completed = await completePaymentInitiation({ payment, booking, result, actor, requestId });
    return Payment.findById(completed.payment._id);
  }

  try {
    result = await provider.retrievePayment(payment);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    logger.warn(`Unable to sync ${payment.provider} payment ${payment.reference}: ${error.message}`);
    throw new ApiError(httpStatus.BAD_GATEWAY, 'Unable to reach the payment provider', true, '', 'PAYMENT_PROVIDER_ERROR');
  }
  payment.lastSyncedAt = new Date();

  if (result.status === 'succeeded') {
    return markPaymentSucceeded(payment, result, actor, requestId);
  }
  if (result.status === 'cancelled') {
    return markPaymentCancelled(payment, result, actor, requestId);
  }
  if (result.status === 'failed') {
    return markPaymentFailed(payment, result, actor, requestId);
  }
  if (result.status === 'refunded') {
    return recordExternalRefund(
      payment,
      {
        amountMinor: result.amountMinor || payment.amountMinor,
        providerRefundId: `paynow:${payment.providerPaymentId || payment.reference}`,
        providerStatus: 'refunded',
        reason: 'Refund reported by the payment provider',
      },
      requestId
    );
  }

  if (!['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) {
    payment.providerStatus = result.providerStatus || payment.providerStatus;
    payment.providerPaymentId = result.providerPaymentId || payment.providerPaymentId;
    payment.providerChargeId = result.providerChargeId || payment.providerChargeId;
    if (result.status) payment.status = result.status;
    await payment.save();
  }
  return payment;
};

const syncPayment = async (actor, paymentId, requestId) => {
  const payment = await getOwnedPayment(actor, paymentId);
  if (['succeeded', 'refunded', 'partially_refunded'].includes(payment.status) && payment.refundedAmountMinor > 0) {
    return payment;
  }
  return syncPaymentBySystem(payment, actor, requestId);
};

const updateBookingAfterPaymentSuccess = async ({ payment, hasSchedule, now }) => {
  let booking = await Booking.findById(payment.booking);

  for (let attempt = 0; attempt < 5 && booking; attempt += 1) {
    const totals = await Payment.aggregate([
      {
        $match: {
          booking: booking._id,
          status: { $in: ['succeeded', 'partially_refunded', 'refunded'] },
          receivedAmountMinor: { $gt: 0 },
        },
      },
      { $group: { _id: null, paidMinor: { $sum: '$receivedAmountMinor' } } },
    ]);
    const paidTotal = totals.length ? totals[0].paidMinor : 0;
    const dueMinor = bookingAmountDue(booking);
    const fullyPaid = paidTotal >= dueMinor;
    const baseUpdate = {
      amountDueMinor: dueMinor,
      giftCardCreditMinor: booking.giftCardCreditMinor || 0,
      paidAmountMinor: paidTotal,
      latestPayment: payment._id,
      paidAt: booking.paidAt || payment.paidAt || now,
    };

    if (['cancelled', 'no-show'].includes(booking.status)) {
      const updated = await Booking.findOneAndUpdate(
        { _id: booking._id, status: booking.status },
        {
          $set: {
            ...baseUpdate,
            paymentStatus: 'paid',
            refundStatus: 'pending',
            refundAmountMinor: payment.amountMinor,
          },
        },
        { returnDocument: 'after' }
      );
      if (updated) return { booking: updated, confirmedByPayment: false };
    } else if (['pending', 'confirmed', 'completed'].includes(booking.status)) {
      const update = { ...baseUpdate };
      if (fullyPaid) {
        update.paymentStatus = 'paid';
        update.fullyPaidAt = booking.fullyPaidAt || now;
      } else if (hasSchedule && paidTotal > 0) {
        update.paymentStatus = 'deposit_paid';
      } else if (paidTotal > 0) {
        update.paymentStatus = 'requires_payment';
      }
      const confirmedByPayment = booking.status === 'pending' && paidTotal > 0;
      if (confirmedByPayment) {
        update.status = 'confirmed';
        update.confirmedAt = booking.confirmedAt || now;
        update.holdExpiresAt = null;
      }

      const updated = await Booking.findOneAndUpdate(
        { _id: booking._id, status: booking.status },
        { $set: update },
        { returnDocument: 'after' }
      );
      if (updated) return { booking: updated, confirmedByPayment };
    } else {
      return { booking, confirmedByPayment: false };
    }

    // A concurrent lifecycle transition won this attempt. Re-read and apply
    // the payment totals against the new status instead of overwriting it.
    booking = await Booking.findById(payment.booking);
  }

  if (booking) {
    throw new Error(`Unable to apply payment ${payment.reference} after concurrent booking changes`);
  }
  return { booking: null, confirmedByPayment: false };
};

const applySucceededSideEffects = async (payment, actor, requestId) => {
  if (!payment || payment.status !== 'succeeded' || payment.refundedAmountMinor > 0) return payment;

  await ledgerService.recordCharge(payment, actor);
  const existingBooking = await Booking.findById(payment.booking).select('_id').lean();
  if (!existingBooking) return payment;
  const hasSchedule = await DepositSchedule.exists({
    booking: existingBooking._id,
    status: { $in: ['pending_deposit', 'deposit_paid', 'completed'] },
  });
  const now = new Date();
  const { booking, confirmedByPayment } = await updateBookingAfterPaymentSuccess({
    payment,
    hasSchedule,
    now,
  });
  if (!booking) return payment;

  if (booking.status === 'cancelled' || booking.status === 'no-show') {
    // The payment completed after the booking was cancelled. Keep the money
    // recorded, then refund it according to the snapshotted policy.
    await depositScheduleService
      .syncForBooking({ bookingId: booking._id, paidAmountMinor: booking.paidAmountMinor || 0, actor, requestId })
      .catch((error) => logger.warn(`Unable to sync cancelled booking schedule: ${error.message}`));
    await createRefundForPayment(payment, {
      amountMinor: payment.amountMinor,
      reason: 'Payment completed after the booking was cancelled',
      trigger: 'late_payment',
      overridePolicy: true,
      actor,
      requestId,
    }).catch((error) => logger.warn(`Unable to refund late payment ${payment.reference}: ${error.message}`));
  } else {
    await depositScheduleService
      .syncForBooking({ bookingId: booking._id, paidAmountMinor: booking.paidAmountMinor || 0, actor, requestId })
      .catch((error) => logger.warn(`Unable to sync deposit schedule: ${error.message}`));
    if (confirmedByPayment) {
      await auditBooking(booking, 'booking.confirmed', actor, requestId, { source: 'payment' });
      await notificationService
        .enqueueBookingNotification(booking._id, 'booking.confirmed')
        .catch((error) => logger.warn(`Unable to enqueue payment-confirmed notification: ${error.message}`));
    }

    const overpaymentMinor = Math.max(0, (booking.paidAmountMinor || 0) - bookingAmountDue(booking));
    const refundableOverpayment = Math.min(overpaymentMinor, refundableAmount(payment));
    if (refundableOverpayment > 0) {
      await createRefundForPayment(payment, {
        amountMinor: refundableOverpayment,
        reason: 'Payment exceeded the booking amount due',
        trigger: 'late_payment',
        overridePolicy: true,
        actor,
        requestId,
      }).catch((error) => logger.warn(`Unable to refund excess payment ${payment.reference}: ${error.message}`));
    }
  }

  if (booking.promoDiscountMinor > 0) {
    await ledgerService.recordPromoDiscount(booking, actor).catch((error) => {
      logger.warn(`Unable to record promo discount ledger entry: ${error.message}`);
    });
  }
  await promoCodeService.markPromoApplied(booking).catch((error) => {
    logger.warn(`Unable to mark promo redemption applied: ${error.message}`);
  });
  await invoiceService.refreshForBooking({ bookingId: booking._id, actor }).catch((error) => {
    logger.warn(`Unable to refresh invoice for booking ${booking._id}: ${error.message}`);
  });

  return payment;
};

const markPaymentSucceeded = async (payment, details, actor, requestId) => {
  if (typeof details.amountMinor === 'number' && details.amountMinor !== payment.amountMinor) {
    await auditPayment(payment, 'payment.failed', actor, requestId, {
      reason: 'amount_mismatch',
      expectedMinor: payment.amountMinor,
      receivedMinor: details.amountMinor,
    });
    throw new ApiError(
      httpStatus.CONFLICT,
      'Provider amount does not match the payment amount',
      true,
      '',
      'PAYMENT_AMOUNT_MISMATCH'
    );
  }
  if (details.currency && String(details.currency).toUpperCase() !== payment.currency) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Provider currency does not match the payment currency',
      true,
      '',
      'PAYMENT_CURRENCY_MISMATCH'
    );
  }

  const received = details.amountReceivedMinor || payment.amountMinor;
  const updated = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $nin: ['succeeded', 'partially_refunded', 'refunded'] } },
    {
      $set: {
        status: 'succeeded',
        active: false,
        receivedAmountMinor: received,
        capturedAmountMinor: received,
        providerStatus: details.providerStatus || 'succeeded',
        providerChargeId: details.providerChargeId || payment.providerChargeId,
        providerPaymentId: details.providerPaymentId || payment.providerPaymentId,
        paidAt: new Date(),
        failedAt: null,
        failureCode: null,
        failureMessage: null,
        lastSyncedAt: new Date(),
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    const existing = await Payment.findById(payment._id);
    if (existing && existing.status === 'succeeded' && existing.refundedAmountMinor === 0) {
      // Repair a booking/ledger side effect that a previous crash may have
      // missed. Ledger writes are deduplicated by `charge:<paymentId>`.
      await applySucceededSideEffects(existing, actor, requestId);
    }
    return existing;
  }

  await auditPayment(updated, 'payment.succeeded', actor, requestId, {
    providerChargeId: updated.providerChargeId,
  });
  const applied = await applySucceededSideEffects(updated, actor, requestId);
  await outboundWebhookService.emitEventSafe({ type: 'payment.succeeded', data: paymentEventData(updated) });
  return applied;
};

const markPaymentFailed = async (payment, details, actor, requestId) => {
  const updated = await Payment.findOneAndUpdate(
    {
      _id: payment._id,
      status: { $nin: ['succeeded', 'partially_refunded', 'refunded', 'failed', 'cancelled'] },
    },
    {
      $set: {
        status: 'failed',
        active: false,
        failedAt: new Date(),
        failureCode: (details && details.failureCode) || 'PAYMENT_FAILED',
        failureMessage: (details && details.failureMessage) || 'The payment provider reported a failure',
        providerStatus: (details && details.providerStatus) || 'failed',
        lastSyncedAt: new Date(),
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) return Payment.findById(payment._id);

  await auditPayment(updated, 'payment.failed', actor, requestId, { failureCode: updated.failureCode });
  await Booking.updateOne(
    { _id: updated.booking, paymentStatus: 'requires_payment' },
    { $set: { paymentStatus: 'failed' } }
  );
  await outboundWebhookService.emitEventSafe({ type: 'payment.failed', data: paymentEventData(updated) });
  return updated;
};

const markPaymentCancelled = async (payment, details, actor, requestId) => {
  const updated = await Payment.findOneAndUpdate(
    {
      _id: payment._id,
      status: { $nin: ['succeeded', 'partially_refunded', 'refunded', 'failed', 'cancelled'] },
    },
    {
      $set: {
        status: 'cancelled',
        active: false,
        cancelledAt: new Date(),
        providerStatus: (details && details.providerStatus) || 'cancelled',
        lastSyncedAt: new Date(),
      },
    },
    { returnDocument: 'after' }
  );
  if (!updated) return Payment.findById(payment._id);

  await auditPayment(updated, 'payment.cancelled', actor, requestId);
  await Booking.updateOne(
    { _id: updated.booking, paymentStatus: 'requires_payment' },
    { $set: { paymentStatus: 'unpaid' } }
  );
  return updated;
};

const capturePayment = async (actor, paymentId, requestId) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can capture a payment', true, '', 'FORBIDDEN');
  }
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new ApiError(httpStatus.NOT_FOUND, 'Payment not found', true, '', 'PAYMENT_NOT_FOUND');
  if (payment.status === 'succeeded') return payment;
  if (payment.status !== 'requires_capture') {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Payment cannot be captured from ${payment.status}`,
      true,
      '',
      'PAYMENT_NOT_CAPTURABLE'
    );
  }
  if (payment.provider !== 'stripe') {
    throw new ApiError(httpStatus.CONFLICT, 'Only Stripe payments support capture', true, '', 'PAYMENT_NOT_CAPTURABLE');
  }

  let result;
  try {
    result = await providers.getProvider(payment.provider).capturePayment(payment, payment.amountMinor);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    logger.warn(`Unable to capture ${payment.provider} payment ${payment.reference}: ${error.message}`);
    throw new ApiError(httpStatus.BAD_GATEWAY, 'Unable to capture the payment', true, '', 'PAYMENT_PROVIDER_ERROR');
  }
  if (result.status !== 'succeeded') {
    return markPaymentFailed(payment, result, actor, requestId);
  }
  const captured = await markPaymentSucceeded(payment, result, actor, requestId);
  await auditPayment(captured, 'payment.captured', actor, requestId, { amountMinor: payment.amountMinor });
  return captured;
};

const cancelPayment = async (actor, paymentId, requestId) => {
  const payment = await getOwnedPayment(actor, paymentId);
  if (['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'A successful payment cannot be cancelled; refund it instead',
      true,
      '',
      'PAYMENT_NOT_CANCELLABLE'
    );
  }
  if (payment.status === 'cancelled') return payment;
  if (!ACTIVE_STATUSES.includes(payment.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      `Payment cannot be cancelled from ${payment.status}`,
      true,
      '',
      'PAYMENT_NOT_CANCELLABLE'
    );
  }
  try {
    const provider = providers.getProvider(payment.provider);
    if (typeof provider.cancelPayment === 'function') {
      await provider.cancelPayment(payment);
    }
  } catch (error) {
    logger.warn(`Unable to cancel ${payment.provider} payment ${payment.reference}: ${error.message}`);
  }
  return markPaymentCancelled(payment, { providerStatus: 'cancelled' }, actor, requestId);
};

const cancelActivePaymentsForBooking = async (booking, actor, requestId) => {
  const active = await Payment.find({ booking: booking._id, active: true });
  let cancelled = 0;
  for (const payment of active) {
    try {
      const provider = providers.getProvider(payment.provider);
      if (typeof provider.cancelPayment === 'function') {
        await provider.cancelPayment(payment).catch(() => null);
      }
    } catch (error) {
      logger.warn(`Unable to cancel ${payment.provider} payment ${payment.reference}: ${error.message}`);
    }
    await markPaymentCancelled(payment, { providerStatus: 'cancelled' }, actor, requestId);
    cancelled += 1;
  }
  return cancelled;
};

const refundableAmount = (payment) => {
  const received = payment.receivedAmountMinor || payment.amountMinor;
  return Math.max(0, received - (payment.refundedAmountMinor || 0) - (payment.reservedRefundMinor || 0));
};

const refreshBookingRefundState = async ({ bookingId, session }) => {
  const booking = await Booking.findById(bookingId).session(session);
  if (!booking) return null;
  const paymentTotals = await Payment.aggregate([
    {
      $match: {
        booking: bookingId,
        status: { $in: ['succeeded', 'partially_refunded', 'refunded'] },
      },
    },
    {
      $group: {
        _id: null,
        received: { $sum: { $ifNull: ['$receivedAmountMinor', '$amountMinor'] } },
      },
    },
  ]).session(session);
  const refunds = await Refund.find({ booking: bookingId }).select('amountMinor status').session(session).lean();
  const pendingRefund = refunds
    .filter((refund) => ['pending', 'requires_reconciliation'].includes(refund.status))
    .reduce((sum, refund) => sum + refund.amountMinor, 0);
  const succeededRefund = refunds
    .filter((refund) => refund.status === 'succeeded')
    .reduce((sum, refund) => sum + refund.amountMinor, 0);
  const hasFailedRefund = refunds.some((refund) => refund.status === 'failed');
  const giftCardRefundedMinor = booking.giftCardRefundedMinor || 0;
  const totalRefunded = succeededRefund + giftCardRefundedMinor;
  const paymentTotal = paymentTotals[0] || { received: 0 };
  const { received: totalReceived } = paymentTotal;

  let { paymentStatus } = booking;
  if (totalReceived > 0) {
    if (succeededRefund >= totalReceived) {
      paymentStatus = 'refunded';
    } else if (succeededRefund > 0) {
      paymentStatus = 'partially_refunded';
    } else {
      const dueMinor = bookingAmountDue(booking);
      const hasSchedule = await DepositSchedule.exists({
        booking: booking._id,
        status: { $in: ['pending_deposit', 'deposit_paid', 'completed'] },
      }).session(session);
      if (totalReceived >= dueMinor) paymentStatus = 'paid';
      else if (hasSchedule && totalReceived > 0) paymentStatus = 'deposit_paid';
      else if (totalReceived > 0) paymentStatus = 'requires_payment';
    }
  }

  let refundStatus = 'none';
  if (pendingRefund > 0) {
    refundStatus = 'pending';
  } else if (['cancelled', 'no-show'].includes(booking.status) && (booking.refundAmountMinor || 0) > 0) {
    if (totalRefunded >= booking.refundAmountMinor) refundStatus = 'refunded';
    else if (hasFailedRefund) refundStatus = 'failed';
    else refundStatus = 'pending';
  } else if (succeededRefund > 0) {
    refundStatus = 'refunded';
  } else if (hasFailedRefund) {
    refundStatus = 'failed';
  }

  const update = {
    paymentStatus,
    refundStatus,
    refundAllocatedMinor: pendingRefund + succeededRefund + giftCardRefundedMinor,
  };
  if (refundStatus === 'refunded' && !booking.refundedAt) update.refundedAt = new Date();
  return Booking.findOneAndUpdate({ _id: bookingId }, { $set: update }, { session, returnDocument: 'after' });
};

const reserveRefundForPayment = async ({
  paymentId,
  amountMinor,
  reason,
  trigger = 'operator',
  overridePolicy = false,
  actor = null,
  requestId = null,
  extra = {},
}) => {
  if (!Number.isInteger(amountMinor) || amountMinor < 1) {
    throw new ApiError(httpStatus.CONFLICT, 'Refund amount must be a positive integer', true, '', 'REFUND_INVALID_AMOUNT');
  }

  return withTransaction(async (session) => {
    const payment = await Payment.findById(paymentId).session(session);
    if (!payment) throw new ApiError(httpStatus.NOT_FOUND, 'Payment not found', true, '', 'PAYMENT_NOT_FOUND');
    if (!REFUNDABLE_STATUSES.includes(payment.status)) {
      throw new ApiError(httpStatus.CONFLICT, 'Payment is not refundable', true, '', 'PAYMENT_NOT_REFUNDABLE');
    }
    const available = refundableAmount(payment);
    if (amountMinor > available) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Refund must be between 1 and ${available} minor units`,
        true,
        '',
        'REFUND_EXCEEDS_PAYMENT'
      );
    }

    const booking = await Booking.findById(payment.booking).session(session);
    if (booking && booking.status === 'cancelled' && !overridePolicy) {
      const policyRemaining = Math.max(0, (booking.refundAmountMinor || 0) - (booking.refundAllocatedMinor || 0));
      if (policyRemaining < 1) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'The cancellation policy does not allow a refund for this booking',
          true,
          '',
          'REFUND_NOT_ALLOWED_BY_POLICY'
        );
      }
      if (amountMinor > policyRemaining) {
        throw new ApiError(
          httpStatus.CONFLICT,
          `Refund exceeds the policy amount of ${policyRemaining} minor units`,
          true,
          '',
          'REFUND_EXCEEDS_POLICY'
        );
      }
    }

    const reservedPayment = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        status: { $in: REFUNDABLE_STATUSES },
        $expr: {
          $gte: [
            {
              $subtract: [
                { $ifNull: ['$receivedAmountMinor', '$amountMinor'] },
                { $add: [{ $ifNull: ['$refundedAmountMinor', 0] }, { $ifNull: ['$reservedRefundMinor', 0] }] },
              ],
            },
            amountMinor,
          ],
        },
      },
      { $inc: { reservedRefundMinor: amountMinor } },
      { session, returnDocument: 'after' }
    );
    if (!reservedPayment) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Refund exceeds the remaining refundable amount',
        true,
        '',
        'REFUND_EXCEEDS_PAYMENT'
      );
    }

    if (booking) {
      if (booking.status === 'cancelled' && !overridePolicy) {
        const allocated = await Booking.findOneAndUpdate(
          {
            _id: booking._id,
            $expr: {
              $gte: [
                {
                  $subtract: [{ $ifNull: ['$refundAmountMinor', 0] }, { $ifNull: ['$refundAllocatedMinor', 0] }],
                },
                amountMinor,
              ],
            },
          },
          { $inc: { refundAllocatedMinor: amountMinor } },
          { session, returnDocument: 'after' }
        );
        if (!allocated) {
          throw new ApiError(
            httpStatus.CONFLICT,
            'Refund exceeds the remaining cancellation-policy amount',
            true,
            '',
            'REFUND_EXCEEDS_POLICY'
          );
        }
      } else {
        const allocated = await Booking.updateOne(
          { _id: booking._id },
          { $inc: { refundAllocatedMinor: amountMinor } },
          { session }
        );
        if (!allocated.matchedCount) throw new Error(`Booking ${booking._id} not found while reserving refund`);
      }
    }

    const refundId = new mongoose.Types.ObjectId();
    const [refund] = await Refund.create(
      [
        {
          _id: refundId,
          reference: `REF-${refundId.toHexString().slice(-12).toUpperCase()}`,
          payment: payment._id,
          booking: payment.booking,
          user: payment.user,
          provider: payment.provider,
          currency: payment.currency,
          amountMinor,
          status: 'pending',
          trigger,
          reason: reason || null,
          overridePolicy,
          requestedBy: actor ? actor._id || actor.id : null,
          providerIdempotencyKey: payment.provider === 'stripe' ? `refund:${refundId}` : null,
          metadata: requestId ? { requestId } : {},
          ...extra,
        },
      ],
      { session }
    );

    await refreshBookingRefundState({ bookingId: payment.booking, session });
    return refund;
  });
};

const completeRefund = async (refund, details = {}, actor, requestId, options = {}) => {
  const providerVerified = Boolean(options.providerVerified);
  const evidenceReference = options.evidenceReference ? String(options.evidenceReference).trim() : null;

  const outcome = await withTransaction(async (session) => {
    const current = await Refund.findById(refund._id).session(session);
    if (!current) throw new ApiError(httpStatus.NOT_FOUND, 'Refund not found', true, '', 'REFUND_NOT_FOUND');
    if (current.status === 'succeeded') return { refund: current, alreadyCompleted: true };

    if (!providerVerified) {
      if (!current.manual || current.provider === 'stripe') {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Only pending manual or Paynow refunds can be completed by an operator',
          true,
          '',
          'REFUND_MANUAL_ONLY'
        );
      }
      if (!evidenceReference) {
        throw new ApiError(
          httpStatus.BAD_REQUEST,
          'A payment or bank evidence reference is required to complete a manual refund',
          true,
          '',
          'REFUND_EVIDENCE_REQUIRED'
        );
      }
      if (current.status !== 'pending') {
        throw new ApiError(
          httpStatus.CONFLICT,
          `Refund cannot be completed from ${current.status}`,
          true,
          '',
          'REFUND_INVALID_TRANSITION'
        );
      }
    } else if (!['pending', 'failed', 'requires_reconciliation'].includes(current.status)) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Refund cannot be completed from ${current.status}`,
        true,
        '',
        'REFUND_INVALID_TRANSITION'
      );
    }

    const allowedStatuses = providerVerified ? ['pending', 'failed', 'requires_reconciliation'] : ['pending'];
    const completionFields = {
      status: 'succeeded',
      providerStatus: (details && details.providerStatus) || 'succeeded',
      processedAt: new Date(),
      failureCode: null,
      failureMessage: null,
    };
    if (details && details.providerRefundId) completionFields.providerRefundId = details.providerRefundId;
    if (evidenceReference) completionFields.evidenceReference = evidenceReference;

    const updated = await Refund.findOneAndUpdate(
      { _id: current._id, status: { $in: allowedStatuses } },
      { $set: completionFields },
      { session, returnDocument: 'after' }
    );
    if (!updated) {
      const latest = await Refund.findById(current._id).session(session);
      if (latest && latest.status === 'succeeded') return { refund: latest, alreadyCompleted: true };
      throw new ApiError(
        httpStatus.CONFLICT,
        `Refund cannot be completed from ${current.status}`,
        true,
        '',
        'REFUND_INVALID_TRANSITION'
      );
    }

    let payment = await Payment.findOneAndUpdate(
      {
        _id: updated.payment,
        status: { $in: REFUNDABLE_STATUSES },
        reservedRefundMinor: { $gte: updated.amountMinor },
        $expr: {
          $lte: [
            { $add: [{ $ifNull: ['$refundedAmountMinor', 0] }, updated.amountMinor] },
            { $ifNull: ['$receivedAmountMinor', '$amountMinor'] },
          ],
        },
      },
      {
        $inc: { refundedAmountMinor: updated.amountMinor, reservedRefundMinor: -updated.amountMinor },
      },
      { session, returnDocument: 'after' }
    );
    if (!payment) {
      // Legacy refunds created before reservation tracking, or a verified late
      // success after a failed attempt, may not hold a reservation. Still allow
      // completion only when total refunded + reserved + this amount fits.
      payment = await Payment.findOneAndUpdate(
        {
          _id: updated.payment,
          status: { $in: REFUNDABLE_STATUSES },
          $expr: {
            $lte: [
              {
                $add: [
                  { $ifNull: ['$refundedAmountMinor', 0] },
                  { $ifNull: ['$reservedRefundMinor', 0] },
                  updated.amountMinor,
                ],
              },
              { $ifNull: ['$receivedAmountMinor', '$amountMinor'] },
            ],
          },
        },
        { $inc: { refundedAmountMinor: updated.amountMinor } },
        { session, returnDocument: 'after' }
      );
    }
    if (!payment) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Refund cannot be claimed against the payment reservation',
        true,
        '',
        'REFUND_RESERVATION_INVALID'
      );
    }

    const received = payment.receivedAmountMinor || payment.amountMinor;
    const fullyRefunded = payment.refundedAmountMinor >= received;
    payment.status = fullyRefunded ? 'refunded' : 'partially_refunded';
    payment.active = false;
    if (fullyRefunded) payment.refundedAt = payment.refundedAt || new Date();
    await payment.save({ session });

    await refreshBookingRefundState({ bookingId: payment.booking, session });
    const creditNote = await invoiceService.applyCompletedRefund({ refund: updated, actor, session });
    return { refund: updated, payment, creditNote, fullyRefunded, alreadyCompleted: false };
  });

  if (outcome.alreadyCompleted) return outcome.refund;

  await ledgerService.recordRefund(outcome.refund, actor);
  await audit('payment.refunded', 'payment', outcome.payment._id, actor, requestId, {
    refund: outcome.refund._id,
    amountMinor: outcome.refund.amountMinor,
    fullyRefunded: outcome.fullyRefunded,
  });
  await audit('refund.completed', 'refund', outcome.refund._id, actor, requestId, {
    payment: outcome.payment._id,
    amountMinor: outcome.refund.amountMinor,
  });
  if (outcome.creditNote) {
    await audit('credit_note.issued', 'credit_note', outcome.creditNote._id, actor, requestId, {
      creditNoteNumber: outcome.creditNote.creditNoteNumber,
      invoice: outcome.creditNote.invoice,
      amountMinor: outcome.creditNote.amountMinor,
      currency: outcome.creditNote.currency,
      source: 'refund',
      refund: outcome.refund._id,
    });
  }
  await notificationService
    .enqueueRefundNotification(outcome.refund._id)
    .catch((error) => logger.warn(`Unable to enqueue refund notification: ${error.message}`));
  await outboundWebhookService.emitEventSafe({
    type: 'refund.completed',
    data: {
      refundId: String(outcome.refund._id),
      paymentId: String(outcome.refund.payment),
      bookingId: String(outcome.refund.booking),
      userId: outcome.refund.user ? String(outcome.refund.user) : null,
      amountMinor: outcome.refund.amountMinor,
      currency: outcome.refund.currency,
      status: outcome.refund.status,
    },
  });

  return outcome.refund;
};

const failRefund = async (refund, details = {}, actor, requestId) => {
  const outcome = await withTransaction(async (session) => {
    const current = await Refund.findById(refund._id).session(session);
    if (!current) throw new ApiError(httpStatus.NOT_FOUND, 'Refund not found', true, '', 'REFUND_NOT_FOUND');
    if (['failed', 'succeeded'].includes(current.status)) return { refund: current, changed: false };

    const updated = await Refund.findOneAndUpdate(
      { _id: refund._id, status: { $in: ['pending', 'requires_reconciliation'] } },
      {
        $set: {
          status: 'failed',
          providerStatus: (details && details.providerStatus) || 'failed',
          failureCode: (details && details.failureCode) || 'REFUND_FAILED',
          failureMessage: (details && details.failureMessage) || 'The refund could not be processed',
          processedAt: new Date(),
        },
      },
      { session, returnDocument: 'after' }
    );
    if (!updated) {
      return { refund: await Refund.findById(refund._id).session(session), changed: false };
    }

    const reserved = await Payment.findOneAndUpdate(
      { _id: updated.payment, reservedRefundMinor: { $gte: updated.amountMinor } },
      { $inc: { reservedRefundMinor: -updated.amountMinor } },
      { session, returnDocument: 'after' }
    );
    if (!reserved) {
      logger.warn(`No refund reservation found to release for refund ${updated.reference}`);
    }
    await refreshBookingRefundState({ bookingId: updated.booking, session });
    return { refund: updated, changed: true };
  });

  if (outcome.changed) {
    await audit('refund.failed', 'refund', outcome.refund._id, actor, requestId, {
      payment: outcome.refund.payment,
      amountMinor: outcome.refund.amountMinor,
    });
  }
  return outcome.refund;
};

const markRefundRequiresReconciliation = async (refund, details = {}, actor, requestId) => {
  const set = {
    status: 'requires_reconciliation',
    providerStatus: details.providerStatus || 'unknown',
    failureCode: 'PROVIDER_OUTCOME_UNKNOWN',
    failureMessage: String(details.failureMessage || 'The provider refund outcome is unknown').slice(0, 500),
  };
  if (details.providerRefundId) set.providerRefundId = details.providerRefundId;
  const updated = await Refund.findOneAndUpdate(
    { _id: refund._id, status: { $in: ['pending', 'requires_reconciliation'] } },
    { $set: set },
    { returnDocument: 'after' }
  );
  if (!updated) return Refund.findById(refund._id);
  await audit('refund.requires_reconciliation', 'refund', updated._id, actor, requestId, {
    payment: updated.payment,
    amountMinor: updated.amountMinor,
    reason: updated.failureMessage,
  });
  return updated;
};

const finalizeProviderRefundResult = async (refund, result, actor, requestId) => {
  if (result.status === 'succeeded') {
    return completeRefund(refund, result, actor, requestId, { providerVerified: true });
  }
  if (result.status === 'failed') {
    return failRefund(refund, result, actor, requestId);
  }

  const set = { providerStatus: result.providerStatus || 'pending' };
  if (result.providerRefundId) set.providerRefundId = result.providerRefundId;
  if (refund.status === 'requires_reconciliation') set.status = 'pending';
  return Refund.findByIdAndUpdate(refund._id, { $set: set }, { returnDocument: 'after' });
};

const executeRefund = async (refund, payment, actor, requestId) => {
  if (payment.provider === 'stripe') {
    let result;
    try {
      result = await providers.getProvider('stripe').refundPayment({
        payment,
        refund,
        amountMinor: refund.amountMinor,
      });
    } catch (error) {
      if (isAmbiguousProviderError(error)) {
        const unknownRefund = await markRefundRequiresReconciliation(
          refund,
          {
            providerRefundId: error.providerRefundId,
            providerStatus: error.providerStatus || 'unknown',
            failureMessage: error.message,
          },
          actor,
          requestId
        );
        if (unknownRefund.status !== 'requires_reconciliation') return unknownRefund;
        throw new ApiError(
          httpStatus.BAD_GATEWAY,
          'The refund provider did not return a final outcome; reconciliation will resolve it',
          true,
          '',
          'REFUND_PROVIDER_RECONCILIATION_REQUIRED'
        );
      }
      await failRefund(refund, { failureCode: 'REFUND_PROVIDER_ERROR', failureMessage: error.message }, actor, requestId);
      throw new ApiError(httpStatus.BAD_GATEWAY, `Unable to process refund: ${error.message}`, true, '', 'REFUND_FAILED');
    }

    let finalized;
    try {
      finalized = await finalizeProviderRefundResult(refund, result, actor, requestId);
    } catch (error) {
      await markRefundRequiresReconciliation(
        refund,
        {
          providerRefundId: result.providerRefundId,
          providerStatus: result.providerStatus,
          failureMessage: error.message,
        },
        actor,
        requestId
      );
      throw error;
    }
    if (result.status === 'failed') {
      throw new ApiError(httpStatus.BAD_GATEWAY, 'Stripe rejected the refund', true, '', 'REFUND_FAILED');
    }
    return finalized;
  }

  // Paynow/local rails do not expose an automated refund API. The refund is
  // recorded as pending so an operator can settle it and mark it complete.
  if (!config.payments.allowManualRefunds) {
    await failRefund(refund, { failureMessage: 'Manual refunds are disabled' }, actor, requestId);
    throw new ApiError(
      httpStatus.CONFLICT,
      'This payment provider requires a manual refund, but manual refunds are disabled',
      true,
      '',
      'REFUND_REQUIRES_MANUAL_PROCESSING'
    );
  }
  refund.manual = true;
  refund.providerStatus = 'pending_manual';
  await refund.save();
  return refund;
};

const createRefundForPayment = async (payment, options) => {
  const {
    amountMinor,
    reason,
    trigger = 'operator',
    overridePolicy = false,
    actor = null,
    requestId = null,
    idempotencyKey = null,
  } = options;

  const refund = await reserveRefundForPayment({
    paymentId: payment._id,
    amountMinor,
    reason,
    trigger,
    overridePolicy,
    actor,
    requestId,
    extra: idempotencyKey ? { idempotencyKey } : {},
  });

  await audit('refund.created', 'refund', refund._id, actor, requestId, {
    payment: payment._id,
    amountMinor,
    trigger,
  });

  const freshPayment = await Payment.findById(refund.payment);
  return executeRefund(refund, freshPayment, actor, requestId);
};

const createRefund = async (actor, paymentId, payload, requestId, idempotencyKey = null) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can refund a payment', true, '', 'FORBIDDEN');
  }
  const scopedIdempotencyKey = hashIdempotencyKey(idempotencyKey);
  if (scopedIdempotencyKey) {
    const prior = await Refund.findOne({ requestedBy: actor.id, idempotencyKey: scopedIdempotencyKey });
    if (prior) return prior;
  }
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new ApiError(httpStatus.NOT_FOUND, 'Payment not found', true, '', 'PAYMENT_NOT_FOUND');

  let amountMinor = payload.amountMinor || refundableAmount(payment);
  if (!payload.amountMinor && !payload.overridePolicy) {
    const booking = await Booking.findById(payment.booking);
    if (booking && booking.status === 'cancelled') {
      const policyRemaining = Math.max(0, (booking.refundAmountMinor || 0) - (booking.refundAllocatedMinor || 0));
      amountMinor = Math.min(amountMinor, policyRemaining);
    }
  }
  if (amountMinor < 1) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'The cancellation policy does not allow a refund for this booking',
      true,
      '',
      'REFUND_NOT_ALLOWED_BY_POLICY'
    );
  }

  try {
    return await createRefundForPayment(payment, {
      amountMinor,
      reason: payload.reason,
      trigger: 'operator',
      overridePolicy: Boolean(payload.overridePolicy),
      actor,
      requestId,
      idempotencyKey: scopedIdempotencyKey,
    });
  } catch (error) {
    if (scopedIdempotencyKey && error.code === 11000) {
      const prior = await Refund.findOne({ requestedBy: actor.id, idempotencyKey: scopedIdempotencyKey });
      if (prior) return prior;
    }
    throw error;
  }
};

const refundForCancellation = async (booking, actor, requestId) => {
  const payments = await Payment.find({ booking: booking._id, status: { $in: REFUNDABLE_STATUSES } }).sort({
    createdAt: 1,
  });
  if (!payments.length) return null;
  const existingRefunds = await Refund.find({
    booking: booking._id,
    status: { $in: ['pending', 'requires_reconciliation', 'succeeded'] },
  });
  const currentBooking = await Booking.findById(booking._id).select('refundAmountMinor refundAllocatedMinor').lean();
  let remaining = Math.max(0, (currentBooking.refundAmountMinor || 0) - (currentBooking.refundAllocatedMinor || 0));
  if (remaining < 1) {
    return existingRefunds.find((refund) => refund.trigger === 'cancellation') || existingRefunds[0] || null;
  }
  let latest = null;
  await payments.reduce(
    (promise, payment) =>
      promise.then(async () => {
        if (remaining < 1) return;
        const amountMinor = Math.min(remaining, refundableAmount(payment));
        if (amountMinor < 1) return;
        latest = await createRefundForPayment(payment, {
          amountMinor,
          reason: booking.cancellationReason || 'Booking cancelled',
          trigger: 'cancellation',
          overridePolicy: false,
          actor,
          requestId,
        });
        remaining -= amountMinor;
      }),
    Promise.resolve()
  );
  return latest;
};

/**
 * Record a refund that was created in the provider dashboard or reported by a
 * webhook. The provider has already moved the money, so no provider refund call
 * is made; the local ledger and payment totals are caught up instead.
 */
const recordExternalRefund = async (payment, details, requestId) => {
  const { providerRefundId = null, providerStatus = 'succeeded', amountMinor, reason } = details;

  if (providerRefundId) {
    const existing = await Refund.findOne({ provider: payment.provider, providerRefundId });
    if (existing) {
      if (existing.status !== 'succeeded') {
        return completeRefund(existing, { providerRefundId, providerStatus }, null, requestId, { providerVerified: true });
      }
      return existing;
    }
  }

  if (!Number.isInteger(amountMinor) || amountMinor < 1) return null;

  const refund = await reserveRefundForPayment({
    paymentId: payment._id,
    amountMinor,
    reason: reason || 'Refund reported by the payment provider',
    trigger: 'chargeback',
    overridePolicy: true,
    extra: { providerRefundId, providerStatus, manual: false },
  });
  return completeRefund(refund, { providerRefundId, providerStatus }, null, requestId, { providerVerified: true });
};

const markRefundCompleted = async (actor, refundId, requestId, evidenceReference = null) => {
  if (!isAdmin(actor)) {
    throw new ApiError(httpStatus.FORBIDDEN, 'Only an admin can complete a refund', true, '', 'FORBIDDEN');
  }
  const refund = await Refund.findById(refundId);
  if (!refund) throw new ApiError(httpStatus.NOT_FOUND, 'Refund not found', true, '', 'REFUND_NOT_FOUND');
  if (refund.status === 'succeeded') return refund;
  if (!evidenceReference || !String(evidenceReference).trim()) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'A payment or bank evidence reference is required to complete a manual refund',
      true,
      '',
      'REFUND_EVIDENCE_REQUIRED'
    );
  }
  return completeRefund(refund, { providerStatus: 'completed_manually' }, actor, requestId, {
    providerVerified: false,
    evidenceReference,
  });
};

const listRefunds = async (actor, paymentId, filter, options) => {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new ApiError(httpStatus.NOT_FOUND, 'Payment not found', true, '', 'PAYMENT_NOT_FOUND');
  if (!isAdmin(actor) && payment.user.toString() !== actor.id.toString()) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this payment', true, '', 'FORBIDDEN');
  }
  return Refund.paginate({ payment: payment._id, ...filter }, { ...options, sortBy: options.sortBy || 'createdAt:desc' });
};

const reconcilePayments = async () => {
  const staleMinutes = config.payments.reconcileStaleMinutes;
  const limit = config.payments.reconcileBatchSize;
  const cutoff = new Date(Date.now() - staleMinutes * 60 * 1000);
  const lookbackStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const stats = {
    payments: 0,
    refunds: 0,
    repaired: 0,
    errors: 0,
    checked: 0,
    succeeded: 0,
    failed: 0,
    stale: 0,
    providerFees: null,
  };

  const stalePayments = await Payment.find({
    createdAt: { $lte: cutoff },
    $and: [
      {
        $or: [
          { status: { $in: ACTIVE_STATUSES } },
          { status: 'requires_reconciliation' },
          {
            status: { $in: ['failed', 'cancelled'] },
            providerPaymentId: { $type: 'string' },
            createdAt: { $gte: lookbackStart },
          },
        ],
      },
      { $or: [{ lastSyncedAt: null }, { lastSyncedAt: { $lte: cutoff } }] },
    ],
  }).limit(limit);

  for (const payment of stalePayments) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      await syncPaymentBySystem(payment, null, 'job:reconcile-payments');
      stats.payments += 1;
      stats.succeeded += 1;
      const refreshed = await Payment.findById(payment._id).select('status').lean();
      if (
        refreshed &&
        (!refreshed.status || ACTIVE_STATUSES.includes(refreshed.status) || refreshed.status === 'requires_reconciliation')
      ) {
        stats.stale += 1;
      }
    } catch (error) {
      stats.errors += 1;
      stats.failed += 1;
      logger.warn(`Payment reconciliation failed for ${payment.reference}: ${error.message}`);
    }
  }

  const reconcileRefunds = await Refund.find({
    provider: 'stripe',
    createdAt: { $lte: cutoff },
    $or: [
      { status: { $in: ['pending', 'requires_reconciliation'] } },
      { status: 'failed', providerRefundId: { $type: 'string' }, createdAt: { $gte: lookbackStart } },
    ],
  }).limit(limit);

  for (const refund of reconcileRefunds) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      const provider = providers.getProvider('stripe');
      let result;
      if (refund.providerRefundId) {
        result = await provider.retrieveRefund(refund);
      } else if (refund.providerIdempotencyKey && ['pending', 'requires_reconciliation'].includes(refund.status)) {
        const payment = await Payment.findById(refund.payment);
        if (!payment) throw new ApiError(httpStatus.NOT_FOUND, 'Payment not found', true, '', 'PAYMENT_NOT_FOUND');
        result = await provider.refundPayment({
          payment,
          refund,
          amountMinor: refund.amountMinor,
        });
      } else {
        stats.stale += 1;
        continue;
      }
      const finalized = await finalizeProviderRefundResult(refund, result, null, 'job:reconcile-payments');
      stats.succeeded += 1;
      if (['succeeded', 'failed'].includes(finalized && finalized.status)) stats.refunds += 1;
      if (finalized && ['pending', 'requires_reconciliation'].includes(finalized.status)) stats.stale += 1;
    } catch (error) {
      if (isAmbiguousProviderError(error)) {
        await markRefundRequiresReconciliation(
          refund,
          { providerStatus: 'unknown', failureMessage: error.message },
          null,
          'job:reconcile-payments'
        ).catch(() => {});
      }
      stats.errors += 1;
      stats.failed += 1;
      logger.warn(`Refund reconciliation failed for ${refund.reference}: ${error.message}`);
    }
  }

  // Repair by the missing/mismatched ledger key rather than by a recent-status
  // time window. applySucceededSideEffects is idempotent; older succeeded
  // payments with a missing `charge:<id>` entry are found as well.
  const chargeIssues = await financialIntegrityService.findPaymentChargeLedgerIssues({ limit });
  for (const issue of chargeIssues.issues) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      if (issue.reason !== 'missing_ledger_entry') {
        stats.failed += 1;
        stats.stale += 1;
        stats.errors += 1;
        logger.warn(`Payment charge ledger mismatch for payment ${issue.resourceId}: ${issue.reason}`);
        continue;
      }
      const payment = await Payment.findById(issue.resourceId);
      if (!payment) throw new ApiError(httpStatus.NOT_FOUND, 'Payment not found', true, '', 'PAYMENT_NOT_FOUND');
      if (payment.status === 'succeeded' && !payment.refundedAmountMinor) {
        await applySucceededSideEffects(payment, null, 'job:reconcile-payments');
      } else {
        await ledgerService.recordCharge(payment, null);
      }
      stats.repaired += 1;
      stats.succeeded += 1;
    } catch (error) {
      stats.failed += 1;
      stats.errors += 1;
      logger.warn(`Payment charge ledger repair failed for payment ${issue.resourceId}: ${error.message}`);
    }
  }

  const refundIssues = await financialIntegrityService.findRefundLedgerIssues({ limit });
  for (const issue of refundIssues.issues) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      if (issue.reason !== 'missing_ledger_entry') {
        stats.failed += 1;
        stats.stale += 1;
        stats.errors += 1;
        logger.warn(`Refund ledger mismatch for refund ${issue.resourceId}: ${issue.reason}`);
        continue;
      }
      const refund = await Refund.findById(issue.resourceId);
      if (!refund) throw new ApiError(httpStatus.NOT_FOUND, 'Refund not found', true, '', 'REFUND_NOT_FOUND');
      await ledgerService.recordRefund(refund, null);
      stats.repaired += 1;
      stats.succeeded += 1;
    } catch (error) {
      stats.failed += 1;
      stats.errors += 1;
      logger.warn(`Refund ledger repair failed for refund ${issue.resourceId}: ${error.message}`);
    }
  }

  const payoutIssues = await financialIntegrityService.findPayoutLedgerIssues({ limit });
  for (const issue of payoutIssues.issues) {
    assertLeaseWritable();
    stats.checked += 1;
    try {
      if (issue.reason !== 'missing_ledger_entry') {
        stats.failed += 1;
        stats.stale += 1;
        stats.errors += 1;
        logger.warn(`Payout ledger mismatch for payout ${issue.resourceId}: ${issue.reason}`);
        continue;
      }
      const payout = await Payout.findById(issue.resourceId);
      if (!payout) throw new ApiError(httpStatus.NOT_FOUND, 'Payout not found', true, '', 'PAYOUT_NOT_FOUND');
      await ledgerService.recordPayout(payout, null);
      stats.repaired += 1;
      stats.succeeded += 1;
    } catch (error) {
      stats.failed += 1;
      stats.errors += 1;
      logger.warn(`Payout ledger repair failed for payout ${issue.resourceId}: ${error.message}`);
    }
  }

  const feeStats = await ledgerService.postProviderFees({ actor: null });
  stats.providerFees = feeStats;
  stats.checked += feeStats.checked;
  stats.succeeded += Math.max(0, feeStats.checked - feeStats.failed);
  stats.failed += feeStats.failed;
  stats.errors += feeStats.errors;
  stats.stale += feeStats.stale;

  return stats;
};

module.exports = {
  createPayment,
  listPayments,
  getPayment,
  syncPayment,
  syncPaymentBySystem,
  capturePayment,
  cancelPayment,
  cancelActivePaymentsForBooking,
  createRefund,
  createRefundForPayment,
  refundForCancellation,
  refreshBookingRefundState,
  completeRefund,
  failRefund,
  markRefundCompleted,
  recordExternalRefund,
  listRefunds,
  refundableAmount,
  reconcilePayments,
  markPaymentSucceeded,
  markPaymentFailed,
  markPaymentCancelled,
  applySucceededSideEffects,
  _services: { audit, auditPayment, markPaymentSucceeded, markPaymentFailed, markPaymentCancelled },
};
