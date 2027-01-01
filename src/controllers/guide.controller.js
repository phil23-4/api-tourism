const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { guideService } = require('../services');

const list = catchAsync(async (req, res) => {
  const guides = await guideService.listPublicGuides({
    type: req.query.type,
    language: req.query.language,
    specialty: req.query.specialty,
    availability: req.query.availability,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', guides });
});

const getPublic = catchAsync(async (req, res) => {
  const guide = await guideService.getPublicGuide({ guideId: req.params.guideId });
  res.status(httpStatus.OK).json({ status: 'success', guide });
});

const getMine = catchAsync(async (req, res) => {
  const profile = await guideService.getOwnProfile(req.user);
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', guide: profile });
});

const updateMine = catchAsync(async (req, res) => {
  const result = await guideService.upsertOwnProfile({
    user: req.user,
    updates: req.body,
    requestId: req.id,
  });
  res.set('Cache-Control', 'private, no-store');
  res.status(result.created ? httpStatus.CREATED : httpStatus.OK).json({ status: 'success', guide: result.profile });
});

const submitVerification = catchAsync(async (req, res) => {
  const result = await guideService.submitOwnVerification({ user: req.user, requestId: req.id });
  res.set('Cache-Control', 'private, no-store');
  res.status(httpStatus.OK).json({ status: 'success', guide: result.profile });
});

module.exports = { list, getPublic, getMine, updateMine, submitVerification };
