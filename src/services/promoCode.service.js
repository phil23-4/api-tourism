const httpStatus = require('http-status');
const { Booking, PromoCode, PromoRedemption } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');

const normalizeCode = (code) =>
  String(code || '')
    .trim()
    .toUpperCase();
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const invalidCode = (message, code = 'PROMO_CODE_INVALID') => new ApiError(httpStatus.BAD_REQUEST, message, true, '', code);

const validatePromoShape = ({ discountType, value, maxDiscountMinor }) => {
  if (discountType === 'percentage' && value > 100) {
    throw invalidCode('Percentage promotions cannot exceed 100');
  }
  if (discountType === 'fixed' && maxDiscountMinor !== null && maxDiscountMinor !== undefined) {
    throw invalidCode('maxDiscountMinor is only meaningful for percentage promotions');
  }
};

const validatePromoWindow = ({ validFrom, validUntil }) => {
  if (validFrom && validUntil && new Date(validFrom).getTime() >= new Date(validUntil).getTime()) {
    throw invalidCode('validFrom must be before validUntil');
  }
};

const createPromoCode = async ({ payload, actor, requestId = null }) => {
  validatePromoShape(payload);
  validatePromoWindow(payload);
  const code = normalizeCode(payload.code);
  let promo;
  try {
    promo = await PromoCode.create({
      ...payload,
      code,
      createdBy: actor ? actor._id || actor.id : null,
      updatedBy: actor ? actor._id || actor.id : null,
    });
  } catch (error) {
    if (error.code === 11000) throw invalidCode('Promotion code already exists', 'PROMO_CODE_DUPLICATE');
    throw error;
  }
  await auditService.recordAuditSafe({
    action: 'promo_code.created',
    resourceType: 'promo_code',
    resourceId: promo._id,
    actor,
    requestId,
    metadata: { code: promo.code, discountType: promo.discountType, value: promo.value },
  });
  return promo;
};

const getPromoCode = async (promoCodeId) => {
  const promo = await PromoCode.findById(promoCodeId);
  if (!promo) throw new ApiError(httpStatus.NOT_FOUND, 'Promotion code not found', true, '', 'PROMO_CODE_NOT_FOUND');
  return promo;
};

const listPromoCodes = async ({ active, code, currency, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (active !== undefined) filter.active = active;
  if (code) {
    // eslint-disable-next-line security/detect-non-literal-regexp
    filter.code = new RegExp(escapeRegex(normalizeCode(code)));
  }
  if (currency) filter.currency = currency;
  const [results, totalResults] = await Promise.all([
    PromoCode.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit),
    PromoCode.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const updatePromoCode = async ({ promoCodeId, updates = {}, actor, requestId = null }) => {
  const promo = await getPromoCode(promoCodeId);
  const nextType = updates.discountType || promo.discountType;
  const nextValue = updates.value !== undefined ? updates.value : promo.value;
  const nextMax = updates.maxDiscountMinor !== undefined ? updates.maxDiscountMinor : promo.maxDiscountMinor;
  validatePromoShape({ discountType: nextType, value: nextValue, maxDiscountMinor: nextMax });
  validatePromoWindow({
    validFrom: updates.validFrom !== undefined ? updates.validFrom : promo.validFrom,
    validUntil: updates.validUntil !== undefined ? updates.validUntil : promo.validUntil,
  });
  const allowed = [
    'description',
    'discountType',
    'value',
    'currency',
    'minSpendMinor',
    'maxDiscountMinor',
    'usageLimit',
    'perUserLimit',
    'firstBookingOnly',
    'validFrom',
    'validUntil',
    'appliesToTours',
    'active',
  ];
  allowed.forEach((field) => {
    if (updates[field] !== undefined) promo[field] = updates[field];
  });
  promo.updatedBy = actor ? actor._id || actor.id : null;
  await promo.save();
  await auditService.recordAuditSafe({
    action: 'promo_code.updated',
    resourceType: 'promo_code',
    resourceId: promo._id,
    actor,
    requestId,
    metadata: { code: promo.code, changed: Object.keys(updates) },
  });
  return promo;
};

const deactivatePromoCode = async ({ promoCodeId, actor, requestId = null }) => {
  const promo = await getPromoCode(promoCodeId);
  promo.active = false;
  promo.updatedBy = actor ? actor._id || actor.id : null;
  await promo.save();
  await auditService.recordAuditSafe({
    action: 'promo_code.deactivated',
    resourceType: 'promo_code',
    resourceId: promo._id,
    actor,
    requestId,
    metadata: { code: promo.code },
  });
  return promo;
};

const calculateDiscount = (promo, subtotalMinor) => {
  const raw =
    promo.discountType === 'percentage'
      ? Math.round((subtotalMinor * promo.value) / 100)
      : Math.min(promo.value, subtotalMinor);
  let discount = Math.min(raw, subtotalMinor);
  if (promo.discountType === 'percentage' && promo.maxDiscountMinor) {
    discount = Math.min(discount, promo.maxDiscountMinor);
  }
  return Math.max(0, discount);
};

const quotePromo = async ({ code, userId, subtotalMinor, currency, tourId }) => {
  const promo = await PromoCode.findOne({ code: normalizeCode(code) });
  if (!promo || !promo.active) throw invalidCode('Promotion code is not valid');
  const now = new Date();
  if (promo.validFrom && promo.validFrom.getTime() > now.getTime()) {
    throw invalidCode('Promotion code is not active yet');
  }
  if (promo.validUntil && promo.validUntil.getTime() < now.getTime()) {
    throw invalidCode('Promotion code has expired');
  }
  if (promo.currency !== currency) throw invalidCode('Promotion code currency does not match the booking');
  if (promo.minSpendMinor && subtotalMinor < promo.minSpendMinor) {
    throw invalidCode('Booking subtotal does not meet the promotion minimum spend');
  }
  if (promo.appliesToTours && promo.appliesToTours.length) {
    const allowed = promo.appliesToTours.some((allowedTour) => String(allowedTour) === String(tourId));
    if (!allowed) throw invalidCode('Promotion code does not apply to this tour');
  }
  if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) {
    throw new ApiError(httpStatus.CONFLICT, 'Promotion code usage limit reached', true, '', 'PROMO_CODE_EXHAUSTED');
  }
  if (promo.perUserLimit !== null) {
    const used = await PromoRedemption.countDocuments({
      promoCode: promo._id,
      user: userId,
      status: { $in: ['reserved', 'applied'] },
    });
    if (used >= promo.perUserLimit) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'Promotion code has already been used by this account',
        true,
        '',
        'PROMO_CODE_USER_LIMIT'
      );
    }
  }
  if (promo.firstBookingOnly) {
    const previous = await Booking.countDocuments({ user: userId, status: { $ne: 'cancelled' } });
    if (previous > 0) throw invalidCode('Promotion code is only valid for a first booking');
  }
  const discountMinor = calculateDiscount(promo, subtotalMinor);
  if (discountMinor < 1) throw invalidCode('Promotion code produces no discount for this booking');
  return { promo, discountMinor };
};

const reservePromoForBooking = async ({ booking, code, discountMinor }) => {
  const promo = await PromoCode.findOne({ code: normalizeCode(code), active: true });
  if (!promo) throw invalidCode('Promotion code is not valid');
  const filter = { _id: promo._id, active: true };
  if (promo.usageLimit !== null) filter.usedCount = { $lt: promo.usageLimit };
  const claimed = await PromoCode.findOneAndUpdate(filter, { $inc: { usedCount: 1 } }, { returnDocument: 'after' });
  if (!claimed) {
    throw new ApiError(httpStatus.CONFLICT, 'Promotion code usage limit reached', true, '', 'PROMO_CODE_EXHAUSTED');
  }
  let redemption;
  try {
    redemption = await PromoRedemption.create({
      promoCode: promo._id,
      code: promo.code,
      booking: booking._id,
      user: booking.user,
      discountMinor,
      currency: booking.currency,
    });
  } catch (error) {
    await PromoCode.updateOne({ _id: promo._id, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }).catch(() => {});
    throw error;
  }
  await Booking.updateOne(
    { _id: booking._id },
    {
      $set: {
        promoCode: promo._id,
        promoRedemption: redemption._id,
        promoDiscountMinor: discountMinor,
      },
    }
  );
  return redemption;
};

const markPromoApplied = async (booking) => {
  const redemption = await PromoRedemption.findOne({ booking: booking._id, status: 'reserved' });
  if (!redemption) return null;
  redemption.status = 'applied';
  redemption.appliedAt = new Date();
  await redemption.save();
  return redemption;
};

const releasePromoForBooking = async (booking) => {
  const redemption = await PromoRedemption.findOne({ booking: booking._id, status: 'reserved' });
  if (!redemption) return null;
  redemption.status = 'released';
  redemption.releasedAt = new Date();
  await redemption.save();
  await PromoCode.updateOne({ _id: redemption.promoCode, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
  return redemption;
};

module.exports = {
  normalizeCode,
  calculateDiscount,
  createPromoCode,
  getPromoCode,
  listPromoCodes,
  updatePromoCode,
  deactivatePromoCode,
  quotePromo,
  reservePromoForBooking,
  markPromoApplied,
  releasePromoForBooking,
};
