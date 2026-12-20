const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { invoiceService } = require('../services');

const get = catchAsync(async (req, res) => {
  const result = await invoiceService.getSharedInvoiceByToken({ token: req.params.token });
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { get };
