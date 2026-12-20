const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { analyticsService } = require('../services');

const respond = (handler) =>
  catchAsync(async (req, res) => {
    const result = await handler({
      from: req.query.from,
      to: req.query.to,
      currency: req.query.currency,
      granularity: req.query.granularity,
      limit: req.query.limit,
    });
    res.status(httpStatus.OK).json({ status: 'success', ...result });
  });

const revenue = respond((query) => analyticsService.revenueOverTime(query));
const topTours = respond((query) => analyticsService.topTours(query));
const topDestinations = respond((query) => analyticsService.topDestinations(query));
const conversion = respond((query) => analyticsService.bookingConversion(query));
const cancellations = respond((query) => analyticsService.cancellationsAndRefunds(query));
const guideEarnings = respond((query) => analyticsService.guideEarnings(query));

module.exports = { revenue, topTours, topDestinations, conversion, cancellations, guideEarnings };
