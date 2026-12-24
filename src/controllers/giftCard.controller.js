const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { giftCardService } = require('../services');

const list = catchAsync(async (req, res) => {
  const giftCards = await giftCardService.listGiftCards({
    status: req.query.status,
    currency: req.query.currency,
    search: req.query.search,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', giftCards });
});

const get = catchAsync(async (req, res) => {
  const result = await giftCardService.getGiftCard(req.params.giftCardId);
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

const create = catchAsync(async (req, res) => {
  const giftCard = await giftCardService.issueGiftCard({
    payload: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', giftCard });
});

const update = catchAsync(async (req, res) => {
  const giftCard = await giftCardService.updateGiftCard({
    giftCardId: req.params.giftCardId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', giftCard });
});

const voidGiftCard = catchAsync(async (req, res) => {
  const giftCard = await giftCardService.voidGiftCard({
    giftCardId: req.params.giftCardId,
    reason: req.body.reason || null,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', giftCard });
});

const redeem = catchAsync(async (req, res) => {
  const result = await giftCardService.redeemForBooking({
    bookingId: req.params.bookingId,
    code: req.body.code,
    actor: req.user,
    requestId: req.id,
    operationKey: req.get('Idempotency-Key') || null,
  });
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { list, get, create, update, voidGiftCard, redeem };
