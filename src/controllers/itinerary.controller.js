const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { itineraryService } = require('../services');

const list = catchAsync(async (req, res) => {
  const itineraries = await itineraryService.listItineraries({
    userId: req.user._id,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', itineraries });
});

const create = catchAsync(async (req, res) => {
  const itinerary = await itineraryService.createItinerary({
    userId: req.user._id,
    name: req.body.name,
    description: req.body.description,
    startDate: req.body.startDate,
    endDate: req.body.endDate,
  });
  res.status(httpStatus.CREATED).json({ status: 'success', itinerary });
});

const getOne = catchAsync(async (req, res) => {
  const itinerary = await itineraryService.getItinerary({
    userId: req.user._id,
    itineraryId: req.params.itineraryId,
  });
  res.status(httpStatus.OK).json({ status: 'success', itinerary });
});

const update = catchAsync(async (req, res) => {
  const itinerary = await itineraryService.updateItinerary({
    userId: req.user._id,
    itineraryId: req.params.itineraryId,
    updates: req.body,
  });
  res.status(httpStatus.OK).json({ status: 'success', itinerary });
});

const remove = catchAsync(async (req, res) => {
  await itineraryService.deleteItinerary({
    userId: req.user._id,
    itineraryId: req.params.itineraryId,
  });
  res.status(httpStatus.NO_CONTENT).send();
});

const addItem = catchAsync(async (req, res) => {
  const itinerary = await itineraryService.addItineraryItem({
    userId: req.user._id,
    itineraryId: req.params.itineraryId,
    targetType: req.body.targetType,
    targetId: req.body.targetId,
    day: req.body.day,
    order: req.body.order,
    note: req.body.note,
  });
  res.status(httpStatus.OK).json({ status: 'success', itinerary });
});

const updateItem = catchAsync(async (req, res) => {
  const itinerary = await itineraryService.updateItineraryItem({
    userId: req.user._id,
    itineraryId: req.params.itineraryId,
    targetType: req.params.targetType,
    targetId: req.params.targetId,
    updates: req.body,
  });
  res.status(httpStatus.OK).json({ status: 'success', itinerary });
});

const removeItem = catchAsync(async (req, res) => {
  const itinerary = await itineraryService.removeItineraryItem({
    userId: req.user._id,
    itineraryId: req.params.itineraryId,
    targetType: req.params.targetType,
    targetId: req.params.targetId,
  });
  res.status(httpStatus.OK).json({ status: 'success', itinerary });
});

module.exports = { list, create, getOne, update, remove, addItem, updateItem, removeItem };
