const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { bookingService, depositScheduleService } = require('../services');

const list = catchAsync(async (req, res) => {
  const schedules = await depositScheduleService.listSchedules({
    status: req.query.status,
    booking: req.query.booking,
    dueBefore: req.query.dueBefore,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', schedules });
});

const get = catchAsync(async (req, res) => {
  const schedule = await depositScheduleService.getSchedule(req.params.scheduleId);
  res.status(httpStatus.OK).json({ status: 'success', schedule });
});

const create = catchAsync(async (req, res) => {
  const schedule = await depositScheduleService.createSchedule({
    booking: req.body.booking,
    depositPercentage: req.body.depositPercentage,
    balanceDueAt: req.body.balanceDueAt || null,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', schedule });
});

const getForBooking = catchAsync(async (req, res) => {
  await bookingService.getBooking(req.user, req.params.bookingId);
  const schedule = await depositScheduleService.getScheduleByBooking(req.params.bookingId);
  if (!schedule) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Deposit schedule not found', true, '', 'DEPOSIT_SCHEDULE_NOT_FOUND');
  }
  res.status(httpStatus.OK).json({ status: 'success', schedule });
});

const createForBooking = catchAsync(async (req, res) => {
  const booking = await bookingService.getBooking(req.user, req.params.bookingId);
  const schedule = await depositScheduleService.createSchedule({
    booking,
    depositPercentage: req.body.depositPercentage,
    balanceDueAt: req.body.balanceDueAt || null,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', schedule });
});

module.exports = { list, get, create, getForBooking, createForBooking };
