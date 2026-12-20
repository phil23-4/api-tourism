const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { giftCardPurchaseService } = require('../services');

const products = catchAsync(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.status(httpStatus.OK).json({ status: 'success', products: giftCardPurchaseService.listProducts() });
});

const createOrder = catchAsync(async (req, res) => {
  const result = await giftCardPurchaseService.createOrder({
    payload: req.body,
    idempotencyKey: req.get('Idempotency-Key') || null,
    requestId: req.id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(result.replayed ? httpStatus.OK : httpStatus.CREATED).json({ status: 'success', ...result });
});

const getOrder = catchAsync(async (req, res) => {
  const result = await giftCardPurchaseService.getPublicOrder({
    orderId: req.params.orderId,
    receiptToken: req.get('X-Gift-Card-Receipt-Token') || '',
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

const balance = catchAsync(async (req, res) => {
  const result = await giftCardPurchaseService.checkBalance({ code: req.body.code, email: req.body.email });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { products, createOrder, getOrder, balance };
