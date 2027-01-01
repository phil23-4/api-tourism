const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { wishlistService } = require('../services');

const list = catchAsync(async (req, res) => {
  const wishlists = await wishlistService.listWishlists({
    userId: req.user._id,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', wishlists });
});

const create = catchAsync(async (req, res) => {
  const wishlist = await wishlistService.createWishlist({
    userId: req.user._id,
    name: req.body.name,
    description: req.body.description,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', wishlist });
});

const getOne = catchAsync(async (req, res) => {
  const wishlist = await wishlistService.getWishlist({
    userId: req.user._id,
    wishlistId: req.params.wishlistId,
  });
  res.status(httpStatus.OK).json({ status: 'success', wishlist });
});

const update = catchAsync(async (req, res) => {
  const wishlist = await wishlistService.updateWishlist({
    userId: req.user._id,
    wishlistId: req.params.wishlistId,
    updates: req.body,
  });
  res.status(httpStatus.OK).json({ status: 'success', wishlist });
});

const remove = catchAsync(async (req, res) => {
  await wishlistService.deleteWishlist({
    userId: req.user._id,
    wishlistId: req.params.wishlistId,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

const addItem = catchAsync(async (req, res) => {
  const wishlist = await wishlistService.addWishlistItem({
    userId: req.user._id,
    wishlistId: req.params.wishlistId,
    targetType: req.body.targetType,
    targetId: req.body.targetId,
    note: req.body.note,
  });
  res.status(httpStatus.OK).json({ status: 'success', wishlist });
});

const removeItem = catchAsync(async (req, res) => {
  const wishlist = await wishlistService.removeWishlistItem({
    userId: req.user._id,
    wishlistId: req.params.wishlistId,
    targetType: req.params.targetType,
    targetId: req.params.targetId,
  });
  res.status(httpStatus.OK).json({ status: 'success', wishlist });
});

module.exports = { list, create, getOne, update, remove, addItem, removeItem };
