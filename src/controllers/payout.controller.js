const httpStatus = require('http-status');
const pick = require('../utils/pick');
const catchAsync = require('../utils/catchAsync');
const { payoutService } = require('../services');

const createdAtFilter = (query) => {
  if (!query.from && !query.to) return undefined;
  const range = {};
  if (query.from) range.$gte = new Date(query.from);
  if (query.to) range.$lte = new Date(query.to);
  return range;
};

const createPayout = catchAsync(async (req, res) => {
  const payout = await payoutService.createPayout(req.user, req.body, req.id, req.get('Idempotency-Key'));
  res.status(httpStatus.CREATED).json({ status: 'success', payout });
});

const listPayouts = catchAsync(async (req, res) => {
  const filter = pick(req.query, ['status', 'provider', 'currency', 'recipient']);
  const range = createdAtFilter(req.query);
  if (range) filter.createdAt = range;
  const options = pick(req.query, ['sortBy', 'limit', 'page']);
  if (!options.sortBy) options.sortBy = 'createdAt:desc';
  const payouts = await payoutService.listPayouts(req.user, filter, options);
  res.status(httpStatus.OK).json({ status: 'success', payouts });
});

const getPayout = catchAsync(async (req, res) => {
  const payout = await payoutService.getPayout(req.user, req.params.payoutId);
  res.status(httpStatus.OK).json({ status: 'success', payout });
});

const markPaid = catchAsync(async (req, res) => {
  const payout = await payoutService.markPayoutPaid(req.user, req.params.payoutId, req.body, req.id);
  res.status(httpStatus.OK).json({ status: 'success', payout });
});

const failPayout = catchAsync(async (req, res) => {
  const payout = await payoutService.failPayout(req.user, req.params.payoutId, req.body, req.id);
  res.status(httpStatus.OK).json({ status: 'success', payout });
});

module.exports = { createPayout, listPayouts, getPayout, markPaid, failPayout };
