const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { favouriteService } = require('../services');

const list = catchAsync(async (req, res) => {
  const favourites = await favouriteService.listFavourites({
    userId: req.user._id,
    type: req.query.type,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', favourites });
});

const add = catchAsync(async (req, res) => {
  const result = await favouriteService.addFavourite({
    userId: req.user._id,
    targetType: req.body.targetType,
    targetId: req.body.targetId,
  });
  res.status(result.created ? httpStatus.CREATED : httpStatus.OK).json({ status: 'success', favourite: result.favourite });
});

const remove = catchAsync(async (req, res) => {
  await favouriteService.removeFavourite({
    userId: req.user._id,
    targetType: req.params.targetType,
    targetId: req.params.targetId,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

module.exports = { list, add, remove };
