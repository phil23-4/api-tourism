const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { promoCodeService } = require('../services');

const list = catchAsync(async (req, res) => {
  const promos = await promoCodeService.listPromoCodes({
    active: req.query.active,
    code: req.query.code,
    currency: req.query.currency,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', promoCodes: promos });
});

const get = catchAsync(async (req, res) => {
  const promoCode = await promoCodeService.getPromoCode(req.params.promoCodeId);
  res.status(httpStatus.OK).json({ status: 'success', promoCode });
});

const create = catchAsync(async (req, res) => {
  const promoCode = await promoCodeService.createPromoCode({
    payload: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', promoCode });
});

const update = catchAsync(async (req, res) => {
  const promoCode = await promoCodeService.updatePromoCode({
    promoCodeId: req.params.promoCodeId,
    updates: req.body,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', promoCode });
});

const deactivate = catchAsync(async (req, res) => {
  const promoCode = await promoCodeService.deactivatePromoCode({
    promoCodeId: req.params.promoCodeId,
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', promoCode });
});

module.exports = { list, get, create, update, deactivate };
