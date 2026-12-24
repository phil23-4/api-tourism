/* eslint-disable no-await-in-loop, no-continue, no-restricted-syntax */
const crypto = require('crypto');
const httpStatus = require('http-status');
const { Booking, DepositSchedule, GiftCard, GiftCardTransaction, Payment } = require('../models');
const ApiError = require('../utils/ApiError');
const { withTransaction } = require('../utils/transaction');
const logger = require('../config/logger');
const auditService = require('./audit.service');
const ledgerService = require('./ledger.service');
const invoiceService = require('./invoice.service');
const promoCodeService = require('./promoCode.service');

const normalizeCode = (code) =>
  String(code || '')
    .trim()
    .toUpperCase();

const generateCode = () => {
  const hex = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `GIFT-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
};

const generatePurchaseCode = () => {
  const hex = crypto.randomBytes(16).toString('hex').toUpperCase();
  return `GIFT-${hex.match(/.{4}/g).join('-')}`;
};

const invalidCard = (message, code = 'GIFT_CARD_INVALID') => new ApiError(httpStatus.BAD_REQUEST, message, true, '', code);

// Gift cards written before FIN-4 do not have a version field. Treat a missing
// version as zero without requiring a backfill.
const cardVersionFilter = (giftCard) => {
  const version = Number(giftCard.version || 0);
  if (version === 0) return { $or: [{ version: 0 }, { version: { $exists: false } }] };
  return { version };
};

const issueGiftCard = async ({ payload, actor, requestId = null }) => {
  const code = payload.code ? normalizeCode(payload.code) : generateCode();
  let giftCard;
  try {
    giftCard = await GiftCard.create({
      code,
      initialAmountMinor: payload.amountMinor,
      balanceMinor: payload.amountMinor,
      currency: payload.currency,
      recipientName: payload.recipientName || null,
      recipientEmail: payload.recipientEmail || null,
      purchaserName: payload.purchaserName || null,
      purchaserEmail: payload.purchaserEmail || null,
      issuedTo: payload.issuedTo || null,
      expiresAt: payload.expiresAt || null,
      issuedBy: actor ? actor._id || actor.id : null,
      sourceOrder: payload.sourceOrder || null,
      metadata: payload.metadata || {},
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(httpStatus.CONFLICT, 'Gift card code already exists', true, '', 'GIFT_CARD_DUPLICATE');
    }
    throw error;
  }
  await GiftCardTransaction.create({
    giftCard: giftCard._id,
    type: 'issue',
    amountMinor: giftCard.initialAmountMinor,
    currency: giftCard.currency,
    balanceAfterMinor: giftCard.balanceMinor,
    actor: actor ? actor._id || actor.id : null,
  });
  await ledgerService.recordGiftCardIssue(giftCard, actor);
  await auditService.recordAuditSafe({
    action: 'gift_card.issued',
    resourceType: 'gift_card',
    resourceId: giftCard._id,
    actor,
    requestId,
    metadata: {
      code: giftCard.code,
      amountMinor: giftCard.initialAmountMinor,
      currency: giftCard.currency,
    },
  });
  return giftCard;
};

const getGiftCard = async (giftCardId) => {
  const giftCard = await GiftCard.findById(giftCardId).populate('issuedBy', 'username email');
  if (!giftCard) throw new ApiError(httpStatus.NOT_FOUND, 'Gift card not found', true, '', 'GIFT_CARD_NOT_FOUND');
  const transactions = await GiftCardTransaction.find({ giftCard: giftCard._id })
    .sort({ createdAt: 1 })
    .populate('actor', 'username email')
    .populate('booking', 'status paymentStatus currency');
  return { giftCard, transactions };
};

const listGiftCards = async ({ status, currency, search, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (currency) filter.currency = currency;
  if (search) {
    // eslint-disable-next-line security/detect-non-literal-regexp
    const expression = new RegExp(
      String(search)
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      'i'
    );
    filter.$or = [
      { code: expression },
      { recipientName: expression },
      { recipientEmail: expression },
      { purchaserName: expression },
      { purchaserEmail: expression },
    ];
  }
  const [results, totalResults] = await Promise.all([
    GiftCard.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    GiftCard.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const updateGiftCard = async ({ giftCardId, updates = {}, actor, requestId = null }) => {
  const giftCard = await GiftCard.findById(giftCardId);
  if (!giftCard) throw new ApiError(httpStatus.NOT_FOUND, 'Gift card not found', true, '', 'GIFT_CARD_NOT_FOUND');
  if (giftCard.status === 'void') {
    throw new ApiError(httpStatus.CONFLICT, 'A void gift card cannot be edited', true, '', 'GIFT_CARD_VOID');
  }
  const set = {};
  ['recipientName', 'recipientEmail', 'purchaserName', 'purchaserEmail', 'issuedTo', 'expiresAt', 'metadata'].forEach(
    (field) => {
      if (updates[field] !== undefined) set[field] = updates[field];
    }
  );
  const updated = await GiftCard.findOneAndUpdate(
    { _id: giftCard._id, status: { $ne: 'void' }, ...cardVersionFilter(giftCard) },
    { $set: set, $inc: { version: 1 } },
    { returnDocument: 'after' }
  );
  if (!updated) {
    const current = await GiftCard.findById(giftCard._id);
    if (!current) throw new ApiError(httpStatus.NOT_FOUND, 'Gift card not found', true, '', 'GIFT_CARD_NOT_FOUND');
    if (current.status === 'void') {
      throw new ApiError(httpStatus.CONFLICT, 'A void gift card cannot be edited', true, '', 'GIFT_CARD_VOID');
    }
    throw new ApiError(
      httpStatus.CONFLICT,
      'Gift card balance changed; reload it before editing',
      true,
      '',
      'GIFT_CARD_CHANGED'
    );
  }
  await auditService.recordAuditSafe({
    action: 'gift_card.updated',
    resourceType: 'gift_card',
    resourceId: updated._id,
    actor,
    requestId,
    metadata: { code: updated.code, changed: Object.keys(set) },
  });
  return updated;
};

const voidGiftCard = async ({ giftCardId, reason = null, actor, requestId = null }) => {
  const outcome = await withTransaction(async (session) => {
    const giftCard = await GiftCard.findById(giftCardId).session(session);
    if (!giftCard) throw new ApiError(httpStatus.NOT_FOUND, 'Gift card not found', true, '', 'GIFT_CARD_NOT_FOUND');
    if (giftCard.status === 'void') {
      throw new ApiError(httpStatus.CONFLICT, 'Gift card is already void', true, '', 'GIFT_CARD_VOID');
    }
    const voidedMinor = giftCard.balanceMinor || 0;
    const now = new Date();
    const updated = await GiftCard.findOneAndUpdate(
      { _id: giftCard._id, status: giftCard.status, ...cardVersionFilter(giftCard) },
      {
        $set: {
          status: 'void',
          voidedAt: now,
          voidReason: reason,
          balanceMinor: 0,
        },
        $inc: { version: 1 },
      },
      { session, returnDocument: 'after' }
    );
    if (!updated) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Gift card balance changed while voiding; reload it and retry',
        true,
        '',
        'GIFT_CARD_CHANGED'
      );
    }
    if (voidedMinor > 0) {
      await GiftCardTransaction.create(
        [
          {
            giftCard: updated._id,
            type: 'void',
            amountMinor: voidedMinor,
            currency: updated.currency,
            balanceAfterMinor: 0,
            actor: actor ? actor._id || actor.id : null,
            metadata: { reason },
          },
        ],
        { session }
      );
      await ledgerService.recordGiftCardVoid(updated, voidedMinor, actor, session);
    }
    return { giftCard: updated, voidedMinor };
  });
  const { giftCard, voidedMinor } = outcome;
  await auditService.recordAuditSafe({
    action: 'gift_card.voided',
    resourceType: 'gift_card',
    resourceId: giftCard._id,
    actor,
    requestId,
    reason,
    metadata: { code: giftCard.code, voidedMinor },
  });
  return giftCard;
};

const redeemForBooking = async ({ bookingId, code, actor, requestId = null, operationKey = null }) => {
  const normalizedCode = normalizeCode(code);
  const key = operationKey ? String(operationKey) : null;
  let outcome;

  try {
    outcome = await withTransaction(async (session) => {
      const booking = await Booking.findById(bookingId).session(session);
      if (!booking) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
      if (!actor || (actor.role !== 'admin' && String(booking.user) !== String(actor.id))) {
        throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this booking', true, '', 'FORBIDDEN');
      }

      if (key) {
        const existing = await GiftCardTransaction.findOne({
          booking: booking._id,
          type: 'redeem',
          operationKey: key,
        }).session(session);
        if (existing) {
          if (normalizeCode(existing.metadata && existing.metadata.code) !== normalizedCode) {
            throw new ApiError(
              httpStatus.CONFLICT,
              'The gift-card operation key was already used for a different code',
              true,
              '',
              'GIFT_CARD_OPERATION_CONFLICT'
            );
          }
          const existingCard = await GiftCard.findById(existing.giftCard).session(session);
          return {
            booking,
            giftCard: existingCard,
            transaction: existing,
            replayed: true,
            confirmedFromGiftCard: false,
          };
        }
      }

      if (!['pending', 'confirmed'].includes(booking.status)) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Gift cards cannot be applied to this booking',
          true,
          '',
          'BOOKING_NOT_PAYABLE'
        );
      }
      if (['paid', 'deposit_paid', 'partially_refunded', 'refunded'].includes(booking.paymentStatus)) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Gift cards must be applied before a payment plan starts',
          true,
          '',
          'GIFT_CARD_BOOKING_NOT_ELIGIBLE'
        );
      }
      if (booking.paidAmountMinor > 0) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Gift cards cannot be applied after a payment has succeeded',
          true,
          '',
          'GIFT_CARD_BOOKING_NOT_ELIGIBLE'
        );
      }
      if (await Payment.exists({ booking: booking._id, active: true }).session(session)) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Cancel the in-progress payment before applying a gift card',
          true,
          '',
          'GIFT_CARD_ACTIVE_PAYMENT'
        );
      }
      const schedule = await DepositSchedule.findOne({
        booking: booking._id,
        status: { $in: ['pending_deposit', 'deposit_paid'] },
      }).session(session);
      if (schedule && (schedule.depositPaidMinor > 0 || schedule.balancePaidMinor > 0)) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Gift cards cannot be applied after a scheduled payment has succeeded',
          true,
          '',
          'GIFT_CARD_BOOKING_NOT_ELIGIBLE'
        );
      }

      const giftCard = await GiftCard.findOne({ code: normalizedCode }).session(session);
      if (!giftCard) throw invalidCard('Gift card code was not recognised', 'GIFT_CARD_NOT_FOUND');
      if (giftCard.status === 'void') throw invalidCard('Gift card is void', 'GIFT_CARD_VOID');
      if (giftCard.status !== 'active') throw invalidCard('Gift card is not active', 'GIFT_CARD_NOT_ACTIVE');
      if (giftCard.expiresAt && giftCard.expiresAt.getTime() <= Date.now()) {
        throw invalidCard('Gift card has expired', 'GIFT_CARD_EXPIRED');
      }
      if (giftCard.currency !== booking.currency) {
        throw invalidCard('Gift card currency does not match the booking', 'GIFT_CARD_CURRENCY_MISMATCH');
      }

      const currentCredit = booking.giftCardCreditMinor || 0;
      const outstanding =
        booking.amountDueMinor !== null && booking.amountDueMinor !== undefined
          ? booking.amountDueMinor
          : Math.max(0, booking.totalPriceMinor - currentCredit);
      if (outstanding < 1) {
        throw new ApiError(httpStatus.CONFLICT, 'Booking has no outstanding amount', true, '', 'BOOKING_ALREADY_PAID');
      }
      const amountMinor = Math.min(giftCard.balanceMinor, outstanding);
      if (amountMinor < 1) throw invalidCard('Gift card has no remaining balance', 'GIFT_CARD_DEPLETED');

      const cardUpdate = { $inc: { balanceMinor: -amountMinor, version: 1 } };
      if (giftCard.balanceMinor === amountMinor) cardUpdate.$set = { status: 'depleted' };
      const updatedGiftCard = await GiftCard.findOneAndUpdate(
        {
          _id: giftCard._id,
          status: 'active',
          balanceMinor: { $gte: amountMinor },
          ...cardVersionFilter(giftCard),
        },
        cardUpdate,
        { session, returnDocument: 'after' }
      );
      if (!updatedGiftCard) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Gift card balance changed; try again',
          true,
          '',
          'GIFT_CARD_BALANCE_CHANGED'
        );
      }

      const transactionPayload = {
        giftCard: updatedGiftCard._id,
        booking: booking._id,
        type: 'redeem',
        amountMinor,
        currency: booking.currency,
        balanceAfterMinor: updatedGiftCard.balanceMinor,
        actor: actor ? actor._id || actor.id : null,
        metadata: { code: updatedGiftCard.code },
      };
      if (key) transactionPayload.operationKey = key;
      const [transaction] = await GiftCardTransaction.create([transactionPayload], { session });
      await ledgerService.recordGiftCardRedemption(updatedGiftCard, booking, transaction, actor, session);

      const nextDue = outstanding - amountMinor;
      const nextCredit = currentCredit + amountMinor;
      const now = new Date();
      let updatedBooking = await Booking.findOneAndUpdate(
        {
          _id: booking._id,
          status: booking.status,
          paymentStatus: booking.paymentStatus,
          giftCardCreditMinor: currentCredit,
        },
        { $set: { giftCardCreditMinor: nextCredit, amountDueMinor: nextDue } },
        { session, returnDocument: 'after' }
      );
      if (!updatedBooking) {
        throw new ApiError(
          httpStatus.CONFLICT,
          'Booking changed while applying the gift card; try again',
          true,
          '',
          'GIFT_CARD_BOOKING_CHANGED'
        );
      }

      let confirmedFromGiftCard = false;
      if (updatedBooking.amountDueMinor === 0) {
        const paidSet = {
          paymentStatus: 'paid',
          fullyPaidAt: now,
          paidAt: updatedBooking.paidAt || now,
        };
        if (updatedBooking.status === 'pending') {
          paidSet.status = 'confirmed';
          paidSet.confirmedAt = now;
          paidSet.holdExpiresAt = null;
          confirmedFromGiftCard = true;
        }
        const paidBooking = await Booking.findOneAndUpdate(
          {
            _id: updatedBooking._id,
            status: updatedBooking.status,
            paymentStatus: updatedBooking.paymentStatus,
            amountDueMinor: 0,
            giftCardCreditMinor: nextCredit,
          },
          { $set: paidSet },
          { session, returnDocument: 'after' }
        );
        if (!paidBooking) {
          throw new ApiError(
            httpStatus.CONFLICT,
            'Booking changed while confirming the gift-card payment; try again',
            true,
            '',
            'GIFT_CARD_BOOKING_CHANGED'
          );
        }
        updatedBooking = paidBooking;
      }

      if (schedule) {
        const scheduleUpdate = { updatedBy: actor ? actor._id || actor.id : null };
        if (updatedBooking.amountDueMinor === 0) {
          scheduleUpdate.status = 'cancelled';
          scheduleUpdate.cancelledAt = now;
        } else {
          const depositAmountMinor = Math.min(
            updatedBooking.amountDueMinor - 1,
            Math.max(1, Math.round((updatedBooking.amountDueMinor * schedule.depositPercentage) / 100))
          );
          scheduleUpdate.totalMinor = updatedBooking.amountDueMinor;
          scheduleUpdate.depositAmountMinor = depositAmountMinor;
          scheduleUpdate.balanceAmountMinor = updatedBooking.amountDueMinor - depositAmountMinor;
        }
        await DepositSchedule.updateOne(
          { _id: schedule._id, status: { $in: ['pending_deposit', 'deposit_paid'] } },
          { $set: scheduleUpdate },
          { session }
        );
      }

      return {
        booking: updatedBooking,
        giftCard: updatedGiftCard,
        transaction,
        replayed: false,
        confirmedFromGiftCard,
      };
    });
  } catch (error) {
    if (error && error.code === 11000 && key) {
      const existing = await GiftCardTransaction.findOne({
        booking: bookingId,
        type: 'redeem',
        operationKey: key,
      });
      if (existing) {
        if (normalizeCode(existing.metadata && existing.metadata.code) !== normalizedCode) {
          throw new ApiError(
            httpStatus.CONFLICT,
            'The gift-card operation key was already used for a different code',
            true,
            '',
            'GIFT_CARD_OPERATION_CONFLICT'
          );
        }
        outcome = {
          booking: await Booking.findById(bookingId),
          giftCard: await GiftCard.findById(existing.giftCard),
          transaction: existing,
          replayed: true,
          confirmedFromGiftCard: false,
        };
      } else {
        throw error;
      }
    } else {
      throw error;
    }
  }

  const { booking: updatedBooking, giftCard: updatedGiftCard, transaction, replayed, confirmedFromGiftCard } = outcome;
  if (!replayed) {
    if (confirmedFromGiftCard) {
      await auditService.recordAuditSafe({
        action: 'booking.confirmed',
        resourceType: 'booking',
        resourceId: updatedBooking._id,
        actor,
        requestId,
        metadata: { source: 'gift_card' },
      });
    }
    if (updatedBooking.amountDueMinor === 0) {
      await promoCodeService.markPromoApplied(updatedBooking).catch(() => {});
      if (updatedBooking.promoDiscountMinor > 0) {
        await ledgerService.recordPromoDiscount(updatedBooking, actor).catch(() => {});
      }
    }
    await auditService.recordAuditSafe({
      action: 'gift_card.updated',
      resourceType: 'gift_card',
      resourceId: updatedGiftCard._id,
      actor,
      requestId,
      metadata: {
        code: updatedGiftCard.code,
        booking: updatedBooking._id,
        amountMinor: transaction.amountMinor,
        balanceAfterMinor: updatedGiftCard.balanceMinor,
      },
    });
    await invoiceService
      .refreshForBooking({ bookingId: updatedBooking._id, actor })
      .catch((error) => logger.warn(`Unable to refresh invoice after gift-card redemption: ${error.message}`));
  }
  return {
    booking: updatedBooking,
    giftCard: updatedGiftCard,
    transaction,
    ...(replayed ? { replayed: true } : {}),
  };
};

/**
 * Restore value from the gift-card redemptions that funded a cancelled booking.
 * The caller computes the policy amount and runs this inside the cancellation
 * transaction, so the card increase, refund transaction, and liability ledger
 * entry all commit or roll back together.
 */
const restoreGiftCardCreditForCancellation = async ({ booking, dueMinor, actor, requestId = null, session }) => {
  if (!session) throw new Error('restoreGiftCardCreditForCancellation requires a transaction session');
  if (!Number.isInteger(dueMinor) || dueMinor < 1) return { restoredMinor: 0 };
  const redemptions = await GiftCardTransaction.find({ booking: booking._id, type: 'redeem' })
    .sort({ createdAt: 1, _id: 1 })
    .session(session);
  let remaining = dueMinor;
  let restoredMinor = 0;
  const now = Date.now();
  for (const redemption of redemptions) {
    if (remaining < 1) break;
    const card = await GiftCard.findById(redemption.giftCard).session(session);
    if (!card) continue;
    if (card.status === 'void' || card.status === 'expired' || (card.expiresAt && card.expiresAt.getTime() <= now)) {
      continue;
    }
    const amountMinor = Math.min(remaining, redemption.amountMinor);
    if (amountMinor < 1) continue;
    const updatedCard = await GiftCard.findOneAndUpdate(
      { _id: card._id, status: { $in: ['active', 'depleted'] }, ...cardVersionFilter(card) },
      { $inc: { balanceMinor: amountMinor, version: 1 }, $set: { status: 'active' } },
      { session, returnDocument: 'after' }
    );
    if (!updatedCard) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Gift card changed while restoring cancellation credit; retry',
        true,
        '',
        'GIFT_CARD_RESTORE_RETRY'
      );
    }
    const [refundTransaction] = await GiftCardTransaction.create(
      [
        {
          giftCard: updatedCard._id,
          booking: booking._id,
          type: 'refund',
          amountMinor,
          currency: updatedCard.currency,
          balanceAfterMinor: updatedCard.balanceMinor,
          actor: actor ? actor._id || actor.id : null,
          metadata: { reason: 'booking_cancellation', redemption: redemption._id },
        },
      ],
      { session }
    );
    await ledgerService.recordGiftCardRefund(updatedCard, booking, refundTransaction, actor, session);
    await auditService.recordAuditSafe({
      action: 'gift_card.credit_restored',
      resourceType: 'gift_card',
      resourceId: updatedCard._id,
      actor,
      requestId,
      metadata: {
        booking: booking._id,
        redemption: redemption._id,
        transaction: refundTransaction._id,
        amountMinor,
        balanceAfterMinor: updatedCard.balanceMinor,
        reason: 'booking_cancellation',
      },
    });
    remaining -= amountMinor;
    restoredMinor += amountMinor;
  }
  if (remaining > 0) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'The original gift card cannot accept all restored credit; contact an administrator',
      true,
      '',
      'GIFT_CARD_RESTORE_FAILED'
    );
  }
  return { restoredMinor };
};

module.exports = {
  generateCode,
  generatePurchaseCode,
  normalizeCode,
  issueGiftCard,
  getGiftCard,
  listGiftCards,
  updateGiftCard,
  voidGiftCard,
  redeemForBooking,
  restoreGiftCardCreditForCancellation,
  versionFilter: cardVersionFilter,
};
