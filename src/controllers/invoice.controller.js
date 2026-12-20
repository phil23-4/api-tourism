const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { invoiceService } = require('../services');

const list = catchAsync(async (req, res) => {
  const invoices = await invoiceService.listInvoices({
    status: req.query.status,
    currency: req.query.currency,
    booking: req.query.booking,
    user: req.query.user,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', invoices });
});

const get = catchAsync(async (req, res) => {
  const result = await invoiceService.getInvoice(req.params.invoiceId);
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

const issue = catchAsync(async (req, res) => {
  const invoice = await invoiceService.issueInvoice({
    bookingId: req.body.bookingId,
    dueAt: req.body.dueAt || null,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', invoice });
});

const voidInvoice = catchAsync(async (req, res) => {
  const invoice = await invoiceService.voidInvoice({
    invoiceId: req.params.invoiceId,
    reason: req.body.reason || null,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', invoice });
});

const issueCreditNote = catchAsync(async (req, res) => {
  const result = await invoiceService.issueCreditNote({
    invoiceId: req.params.invoiceId,
    amountMinor: req.body.amountMinor,
    reason: req.body.reason,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', ...result });
});

module.exports = { list, get, issue, voidInvoice, issueCreditNote };
