const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { invoiceService } = require('../services');

const list = catchAsync(async (req, res) => {
  const invoices = await invoiceService.listTravellerInvoices({
    userId: req.user._id,
    status: req.query.status,
    currency: req.query.currency,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', invoices });
});

const get = catchAsync(async (req, res) => {
  const result = await invoiceService.getTravellerInvoice({
    invoiceId: req.params.invoiceId,
    userId: req.user._id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

const listShareLinks = catchAsync(async (req, res) => {
  const links = await invoiceService.listInvoiceShareLinks({
    invoiceId: req.params.invoiceId,
    userId: req.user._id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...links });
});

const createShareLink = catchAsync(async (req, res) => {
  const shareLink = await invoiceService.createInvoiceShareLink({
    invoiceId: req.params.invoiceId,
    userId: req.user._id,
    expiresInDays: req.body.expiresInDays,
    actor: req.user,
    requestId: req.id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.CREATED).json({ status: 'success', shareLink });
});

const revokeShareLink = catchAsync(async (req, res) => {
  await invoiceService.revokeInvoiceShareLink({
    invoiceId: req.params.invoiceId,
    userId: req.user._id,
    linkId: req.params.shareId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

module.exports = { list, get, listShareLinks, createShareLink, revokeShareLink };
