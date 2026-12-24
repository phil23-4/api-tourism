const httpStatus = require('http-status');
const { Booking, DepositSchedule, Payment } = require('../models');
const ApiError = require('../utils/ApiError');
const auditService = require('./audit.service');

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const amountDue = (booking) => {
  if (booking.amountDueMinor !== null && booking.amountDueMinor !== undefined) return booking.amountDueMinor;
  return Math.max(0, booking.totalPriceMinor - (booking.giftCardCreditMinor || 0));
};

const getScheduleByBooking = async (bookingId) => DepositSchedule.findOne({ booking: bookingId });

const getSchedule = async (scheduleId) => {
  const schedule = await DepositSchedule.findById(scheduleId).populate('booking', 'status paymentStatus departureDate');
  if (!schedule) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Deposit schedule not found', true, '', 'DEPOSIT_SCHEDULE_NOT_FOUND');
  }
  return schedule;
};

const listSchedules = async ({ status, booking, dueBefore, page = 1, limit = 25 } = {}) => {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
  const filter = {};
  if (status) filter.status = status;
  if (booking) filter.booking = booking;
  if (dueBefore) filter.balanceDueAt = { $lte: dueBefore };
  const [results, totalResults] = await Promise.all([
    DepositSchedule.find(filter)
      .sort({ balanceDueAt: 1, createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('booking', 'status paymentStatus totalPriceMinor departureDate'),
    DepositSchedule.countDocuments(filter),
  ]);
  return { results, page: safePage, limit: safeLimit, totalPages: Math.ceil(totalResults / safeLimit), totalResults };
};

const createSchedule = async ({ booking, depositPercentage, balanceDueAt = null, actor, requestId = null }) => {
  const bookingDoc = booking && booking._id ? booking : await Booking.findById(booking);
  if (!bookingDoc) throw new ApiError(httpStatus.NOT_FOUND, 'Booking not found', true, '', 'BOOKING_NOT_FOUND');
  if (!['pending', 'confirmed'].includes(bookingDoc.status)) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'A deposit schedule can only be created for a pending or confirmed booking',
      true,
      '',
      'BOOKING_NOT_PAYABLE'
    );
  }
  if (await DepositSchedule.exists({ booking: bookingDoc._id })) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'This booking already has a deposit schedule',
      true,
      '',
      'DEPOSIT_SCHEDULE_EXISTS'
    );
  }
  if (
    bookingDoc.paidAmountMinor > 0 ||
    ['paid', 'deposit_paid', 'partially_refunded', 'refunded'].includes(bookingDoc.paymentStatus)
  ) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'A deposit schedule cannot be created after a payment has succeeded',
      true,
      '',
      'DEPOSIT_SCHEDULE_NOT_ELIGIBLE'
    );
  }
  if (await Payment.exists({ booking: bookingDoc._id, active: true })) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Cancel the in-progress payment before creating a schedule',
      true,
      '',
      'DEPOSIT_SCHEDULE_ACTIVE_PAYMENT'
    );
  }
  const totalMinor = amountDue(bookingDoc);
  if (totalMinor < 2) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'A deposit schedule requires an outstanding amount of at least two minor units',
      true,
      '',
      'DEPOSIT_SCHEDULE_AMOUNT_INVALID'
    );
  }
  const percentage = Number(depositPercentage);
  if (!Number.isInteger(percentage) || percentage < 1 || percentage > 99) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'depositPercentage must be an integer between 1 and 99',
      true,
      '',
      'DEPOSIT_PERCENTAGE_INVALID'
    );
  }
  const depositAmountMinor = Math.min(totalMinor - 1, Math.max(1, Math.round((totalMinor * percentage) / 100)));
  const balanceAmountMinor = totalMinor - depositAmountMinor;
  const now = new Date();
  const departure = bookingDoc.departureDate || bookingDoc.departureDate;
  const latest = departure ? new Date(departure) : new Date(now.getTime() + 30 * MS_PER_DAY);
  let dueAt = balanceDueAt ? new Date(balanceDueAt) : new Date(Math.max(now.getTime(), latest.getTime() - 7 * MS_PER_DAY));
  if (Number.isNaN(dueAt.getTime())) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'Invalid balance due date', true, '', 'DEPOSIT_DUE_DATE_INVALID');
  }
  if (dueAt.getTime() < now.getTime() - 1000 || dueAt.getTime() > latest.getTime() + MS_PER_DAY) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'balanceDueAt must be now or later and no later than the departure date',
      true,
      '',
      'DEPOSIT_DUE_DATE_INVALID'
    );
  }
  if (dueAt.getTime() < now.getTime()) dueAt = now;
  let schedule;
  try {
    schedule = await DepositSchedule.create({
      booking: bookingDoc._id,
      user: bookingDoc.user,
      currency: bookingDoc.currency,
      totalMinor,
      depositPercentage: percentage,
      depositAmountMinor,
      balanceAmountMinor,
      depositDueAt: now,
      balanceDueAt: dueAt,
      createdBy: actor ? actor._id || actor.id : null,
      updatedBy: actor ? actor._id || actor.id : null,
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(
        httpStatus.CONFLICT,
        'This booking already has a deposit schedule',
        true,
        '',
        'DEPOSIT_SCHEDULE_EXISTS'
      );
    }
    throw error;
  }
  await Booking.updateOne({ _id: bookingDoc._id }, { $set: { depositSchedule: schedule._id } });
  await auditService.recordAuditSafe({
    action: 'deposit_schedule.created',
    resourceType: 'deposit_schedule',
    resourceId: schedule._id,
    actor,
    requestId,
    metadata: {
      booking: bookingDoc._id,
      totalMinor,
      depositAmountMinor,
      balanceAmountMinor,
      balanceDueAt: dueAt,
    },
  });
  return schedule;
};

const nextInstallment = (schedule) => {
  if (!schedule || ['completed', 'cancelled'].includes(schedule.status)) return null;
  if (schedule.depositPaidMinor < schedule.depositAmountMinor) {
    return { amountMinor: schedule.depositAmountMinor - schedule.depositPaidMinor, purpose: 'deposit' };
  }
  if (schedule.balancePaidMinor < schedule.balanceAmountMinor) {
    return { amountMinor: schedule.balanceAmountMinor - schedule.balancePaidMinor, purpose: 'balance' };
  }
  return null;
};

const syncForBooking = async ({ bookingId, paidAmountMinor, actor = null, requestId = null }) => {
  const schedule = await DepositSchedule.findOne({ booking: bookingId });
  if (!schedule || schedule.status === 'cancelled') return schedule;
  const paid = Math.max(0, Number(paidAmountMinor) || 0);
  const depositPaidMinor = Math.min(paid, schedule.depositAmountMinor);
  const balancePaidMinor = Math.max(0, Math.min(paid - schedule.depositAmountMinor, schedule.balanceAmountMinor));
  const now = new Date();
  const update = {
    depositPaidMinor,
    balancePaidMinor,
  };
  if (depositPaidMinor >= schedule.depositAmountMinor) {
    update.depositPaidAt = schedule.depositPaidAt || now;
  }
  let status = 'pending_deposit';
  if (depositPaidMinor >= schedule.depositAmountMinor) status = 'deposit_paid';
  if (balancePaidMinor >= schedule.balanceAmountMinor) {
    status = 'completed';
    update.balancePaidAt = schedule.balancePaidAt || now;
    update.completedAt = schedule.completedAt || now;
  }
  update.status = status;
  update.updatedBy = actor ? actor._id || actor.id : null;
  await DepositSchedule.updateOne({ _id: schedule._id }, { $set: update });
  if (status === 'completed' && schedule.status !== 'completed') {
    await auditService.recordAuditSafe({
      action: 'deposit_schedule.completed',
      resourceType: 'deposit_schedule',
      resourceId: schedule._id,
      actor,
      requestId,
      metadata: { booking: bookingId, totalMinor: schedule.totalMinor },
    });
  } else if (status === 'deposit_paid' && schedule.status === 'pending_deposit') {
    await auditService.recordAuditSafe({
      action: 'deposit_schedule.deposit_paid',
      resourceType: 'deposit_schedule',
      resourceId: schedule._id,
      actor,
      requestId,
      metadata: { booking: bookingId, depositAmountMinor: schedule.depositAmountMinor },
    });
  }
  return DepositSchedule.findById(schedule._id);
};

const cancelForBooking = async ({ bookingId, actor = null, requestId = null }) => {
  const schedule = await DepositSchedule.findOne({ booking: bookingId, status: { $nin: ['cancelled', 'completed'] } });
  if (!schedule) return null;
  schedule.status = 'cancelled';
  schedule.cancelledAt = new Date();
  schedule.updatedBy = actor ? actor._id || actor.id : null;
  await schedule.save();
  await auditService.recordAuditSafe({
    action: 'deposit_schedule.cancelled',
    resourceType: 'deposit_schedule',
    resourceId: schedule._id,
    actor,
    requestId,
    metadata: { booking: bookingId },
  });
  return schedule;
};

module.exports = {
  amountDue,
  getSchedule,
  getScheduleByBooking,
  listSchedules,
  createSchedule,
  nextInstallment,
  syncForBooking,
  cancelForBooking,
};
