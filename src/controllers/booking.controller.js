const httpStatus = require('http-status');
const pick = require('../utils/pick');
const catchAsync = require('../utils/catchAsync');
const { bookingService } = require('../services');

const departDateFilter = (query) => {
  const filter = pick(query, ['status', 'paymentStatus', 'tour']);
  if (query.from || query.to) {
    filter.departureDate = {};
    if (query.from) filter.departureDate.$gte = new Date(query.from);
    if (query.to) filter.departureDate.$lte = new Date(query.to);
  }
  return filter;
};

const createBooking = catchAsync(async (req, res) => {
  const booking = await bookingService.createBooking(req.user, req.body, req.id, req.get('Idempotency-Key'));
  res.status(httpStatus.CREATED).json({ status: 'success', booking });
});

const listBookings = catchAsync(async (req, res) => {
  const filter = departDateFilter(req.query);
  const options = pick(req.query, ['sortBy', 'limit', 'page']);
  if (!options.sortBy) options.sortBy = 'createdAt:desc';
  const bookings = await bookingService.listBookings(req.user, filter, options);
  res.status(httpStatus.OK).json({ status: 'success', bookings });
});

const getBooking = catchAsync(async (req, res) => {
  const booking = await bookingService.getBooking(req.user, req.params.bookingId);
  res.status(httpStatus.OK).json({ status: 'success', booking });
});

const cancelBooking = catchAsync(async (req, res) => {
  const booking = await bookingService.cancelBooking(req.user, req.params.bookingId, req.body.reason, req.id);
  res.status(httpStatus.OK).json({ status: 'success', booking });
});

const confirmBooking = catchAsync(async (req, res) => {
  const booking = await bookingService.confirmBooking(req.user, req.params.bookingId, req.id);
  res.status(httpStatus.OK).json({ status: 'success', booking });
});

const completeBooking = catchAsync(async (req, res) => {
  const booking = await bookingService.completeBooking(req.user, req.params.bookingId, req.id);
  res.status(httpStatus.OK).json({ status: 'success', booking });
});

const markNoShow = catchAsync(async (req, res) => {
  const booking = await bookingService.markNoShow(req.user, req.params.bookingId, req.id);
  res.status(httpStatus.OK).json({ status: 'success', booking });
});

const getAvailability = catchAsync(async (req, res) => {
  const availability = await bookingService.getAvailability(req.params.tourId, req.query.date);
  res.status(httpStatus.OK).json({ status: 'success', availability });
});

module.exports = {
  createBooking,
  listBookings,
  getBooking,
  cancelBooking,
  confirmBooking,
  completeBooking,
  markNoShow,
  getAvailability,
};
