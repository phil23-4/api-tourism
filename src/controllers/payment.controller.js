const httpStatus = require('http-status');
const pick = require('../utils/pick');
const catchAsync = require('../utils/catchAsync');
const { paymentService, ledgerService } = require('../services');

const createdAtFilter = (query) => {
  if (!query.from && !query.to) return undefined;
  const range = {};
  if (query.from) range.$gte = new Date(query.from);
  if (query.to) range.$lte = new Date(query.to);
  return range;
};

const createPayment = catchAsync(async (req, res) => {
  const result = await paymentService.createPayment(req.user, req.body, req.id, req.get('Idempotency-Key'));
  res.status(httpStatus.CREATED).json({
    status: 'success',
    payment: result.payment,
    ...(result.clientSecret ? { clientSecret: result.clientSecret } : {}),
  });
});

const listPayments = catchAsync(async (req, res) => {
  const filter = pick(req.query, ['status', 'provider', 'booking', 'user']);
  const range = createdAtFilter(req.query);
  if (range) filter.createdAt = range;
  const options = pick(req.query, ['sortBy', 'limit', 'page']);
  if (!options.sortBy) options.sortBy = 'createdAt:desc';
  const payments = await paymentService.listPayments(req.user, filter, options);
  res.status(httpStatus.OK).json({ status: 'success', payments });
});

const getPayment = catchAsync(async (req, res) => {
  const payment = await paymentService.getPayment(req.user, req.params.paymentId);
  res.status(httpStatus.OK).json({ status: 'success', payment });
});

const syncPayment = catchAsync(async (req, res) => {
  const payment = await paymentService.syncPayment(req.user, req.params.paymentId, req.id);
  res.status(httpStatus.OK).json({ status: 'success', payment });
});

const cancelPayment = catchAsync(async (req, res) => {
  const payment = await paymentService.cancelPayment(req.user, req.params.paymentId, req.id);
  res.status(httpStatus.OK).json({ status: 'success', payment });
});

const capturePayment = catchAsync(async (req, res) => {
  const payment = await paymentService.capturePayment(req.user, req.params.paymentId, req.id);
  res.status(httpStatus.OK).json({ status: 'success', payment });
});

const createRefund = catchAsync(async (req, res) => {
  const refund = await paymentService.createRefund(
    req.user,
    req.params.paymentId,
    req.body,
    req.id,
    req.get('Idempotency-Key')
  );
  res.status(httpStatus.CREATED).json({ status: 'success', refund });
});

const listRefunds = catchAsync(async (req, res) => {
  const filter = pick(req.query, ['status']);
  if (req.query.type) filter.trigger = req.query.type;
  const options = pick(req.query, ['sortBy', 'limit', 'page']);
  const refunds = await paymentService.listRefunds(req.user, req.params.paymentId, filter, options);
  res.status(httpStatus.OK).json({ status: 'success', refunds });
});

const completeRefund = catchAsync(async (req, res) => {
  const refund = await paymentService.markRefundCompleted(req.user, req.params.refundId, req.id, req.body.evidenceReference);
  res.status(httpStatus.OK).json({ status: 'success', refund });
});

const listLedger = catchAsync(async (req, res) => {
  const filter = pick(req.query, ['type', 'currency', 'direction']);
  const range = createdAtFilter(req.query);
  if (range) filter.createdAt = range;
  const options = pick(req.query, ['sortBy', 'limit', 'page']);
  const [entries, totals] = await Promise.all([ledgerService.list(filter, options), ledgerService.summarize(filter)]);
  res.status(httpStatus.OK).json({
    status: 'success',
    ledger: {
      ...entries,
      totals,
    },
  });
});

module.exports = {
  createPayment,
  listPayments,
  getPayment,
  syncPayment,
  cancelPayment,
  capturePayment,
  createRefund,
  listRefunds,
  completeRefund,
  listLedger,
};
