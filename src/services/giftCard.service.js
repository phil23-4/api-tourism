const crypto = require('crypto');
const httpStatus = require('http-status');
const { Booking, DepositSchedule, GiftCard, GiftCardTransaction, Payment } = require('../models');
const ApiError = require('../utils/ApiError');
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
      .sort({ createdAt: -1 })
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
  ['recipientName', 'recipientEmail', 'purchaserName', 'purchaserEmail', 'issuedTo', 'expiresAt', 'metadata'].forEach(
    (field) => {
      if (updates[field] !== undefined) giftCard[field] = updates[field];
    }
  );
  await giftCard.save();
  await auditService.recordAuditSafe({
    action: 'gift_card.updated',
    resourceType: 'gift_card',
    resourceId: giftCard._id,
    actor,
    requestId,
    metadata: { code: giftCard.code, changed: Object.keys(updates) },
  });
  return giftCard;
};

const voidGiftCard = async ({ giftCardId, reason = null, actor, requestId = null }) => {
  const giftCard = await GiftCard.findById(giftCardId);
  if (!giftCard) throw new ApiError(httpStatus.NOT_FOUND, 'Gift card not found', true, '', 'GIFT_CARD_NOT_FOUND');
  if (giftCard.status === 'void') {
    throw new ApiError(httpStatus.CONFLICT, 'Gift card is already void', true, '', 'GIFT_CARD_VOID');
  }
  const voidedMinor = giftCard.balanceMinor;
  const now = new Date();
  giftCard.status = 'void';
  giftCard.voidedAt = now;
  giftCard.voidReason = reason;
  giftCard.balanceMinor = 0;
  await giftCard.save();
  if (voidedMinor > 0) {
    await GiftCardTransaction.create({
      giftCard: giftCard._id,
      type: 'void',
      amountMinor: voidedMinor,
      currency: giftCard.currency,
      balanceAfterMinor: 0,
      actor: actor ? actor._id || actor.id : null,
      metadata: { reason },
    });
    await ledgerService.recordGiftCardVoid(giftCard, voidedMinor, actor);
  }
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

const redeemForBooking = async ({ bookingId, code, actor, requestId = null }) => {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
  if (!actor || (actor.role !== 'admin' && String(booking.user) !== String(actor.id))) {
    throw new ApiError(httpStatus.FORBIDDEN, 'You do not own this booking', true, '', 'FORBIDDEN');
  }
  if (!['pending', 'confirmed'].includes(booking.status)) {
    throw new ApiError(httpStatus.CONFLICT, 'Gift cards cannot be applied to this booking', true, '', 'BOOKING_NOT_PAYABLE');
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
  if (await Payment.exists({ booking: booking._id, active: true })) {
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
  });
  if (schedule && (schedule.depositPaidMinor > 0 || schedule.balancePaidMinor > 0)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Gift cards cannot be applied after a scheduled payment has succeeded',
      true,
      '',
      'GIFT_CARD_BOOKING_NOT_ELIGIBLE'
    );
  }

  const giftCard = await GiftCard.findOne({ code: normalizeCode(code) });
  if (!giftCard) throw invalidCard('Gift card code was not recognised', 'GIFT_CARD_NOT_FOUND');
  if (giftCard.status === 'void') throw invalidCard('Gift card is void', 'GIFT_CARD_VOID');
  if (giftCard.status !== 'active') throw invalidCard('Gift card is not active', 'GIFT_CARD_NOT_ACTIVE');
  if (giftCard.expiresAt && giftCard.expiresAt.getTime() <= Date.now()) {
    giftCard.status = 'expired';
    await giftCard.save();
    throw invalidCard('Gift card has expired', 'GIFT_CARD_EXPIRED');
  }
  if (giftCard.currency !== booking.currency) {
    throw invalidCard('Gift card currency does not match the booking', 'GIFT_CARD_CURRENCY_MISMATCH');
  }
  const currentCredit = booking.giftCardCreditMinor || 0;
  const outstanding =
    booking.amountDueMinor !== null && booking.amountDueMinor !== undefined
      ? booking.amountDueMinor
      : booking.totalPriceMinor - currentCredit;
  if (outstanding < 1) {
    throw new ApiError(httpStatus.CONFLICT, 'Booking has no outstanding amount', true, '', 'BOOKING_ALREADY_PAID');
  }
  const amountMinor = Math.min(giftCard.balanceMinor, outstanding);
  if (amountMinor < 1) throw invalidCard('Gift card has no remaining balance', 'GIFT_CARD_DEPLETED');

  const updatedGiftCard = await GiftCard.findOneAndUpdate(
    { _id: giftCard._id, status: 'active', balanceMinor: { $gte: amountMinor } },
    { $inc: { balanceMinor: -amountMinor } },
    { returnDocument: 'after' }
  );
  if (!updatedGiftCard) {
    throw new ApiError(httpStatus.CONFLICT, 'Gift card balance changed; try again', true, '', 'GIFT_CARD_BALANCE_CHANGED');
  }
  if (updatedGiftCard.balanceMinor === 0) {
    updatedGiftCard.status = 'depleted';
    await updatedGiftCard.save();
  }
  const transaction = await GiftCardTransaction.create({
    giftCard: updatedGiftCard._id,
    booking: booking._id,
    type: 'redeem',
    amountMinor,
    currency: booking.currency,
    balanceAfterMinor: updatedGiftCard.balanceMinor,
    actor: actor ? actor._id || actor.id : null,
    metadata: { code: updatedGiftCard.code },
  });
  await ledgerService.recordGiftCardRedemption(updatedGiftCard, booking, transaction, actor);

  const nextDue = outstanding - amountMinor;
  const nextCredit = currentCredit + amountMinor;
  const now = new Date();
  const update = {
    giftCardCreditMinor: nextCredit,
    amountDueMinor: nextDue,
  };
  if (schedule) {
    const scheduleUpdate = { updatedBy: actor ? actor._id || actor.id : null };
    if (nextDue < 2) {
      scheduleUpdate.status = 'cancelled';
      scheduleUpdate.cancelledAt = now;
    } else {
      const depositAmountMinor = Math.min(
        nextDue - 1,
        Math.max(1, Math.round((nextDue * schedule.depositPercentage) / 100))
      );
      scheduleUpdate.totalMinor = nextDue;
      scheduleUpdate.depositAmountMinor = depositAmountMinor;
      scheduleUpdate.balanceAmountMinor = nextDue - depositAmountMinor;
    }
    await DepositSchedule.updateOne({ _id: schedule._id }, { $set: scheduleUpdate });
  }
  if (nextDue === 0) {
    update.paymentStatus = 'paid';
    update.fullyPaidAt = now;
    update.paidAt = booking.paidAt || now;
    if (booking.status === 'pending') {
      update.status = 'confirmed';
      update.confirmedAt = now;
      update.holdExpiresAt = null;
    }
  }
  const updatedBooking = await Booking.findByIdAndUpdate(booking._id, { $set: update }, { returnDocument: 'after' });
  if (nextDue === 0 && booking.status === 'pending') {
    await auditService.recordAuditSafe({
      action: 'booking.confirmed',
      resourceType: 'booking',
      resourceId: booking._id,
      actor,
      requestId,
      metadata: { source: 'gift_card' },
    });
  }
  if (nextDue === 0) {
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
      booking: booking._id,
      amountMinor,
      balanceAfterMinor: updatedGiftCard.balanceMinor,
    },
  });
  await invoiceService.refreshForBooking({ bookingId: booking._id, actor }).catch(() => {});
  return { booking: updatedBooking, giftCard: updatedGiftCard, transaction };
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
};
