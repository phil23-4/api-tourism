const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { guideService } = require('../services');

const list = catchAsync(async (req, res) => {
  const guides = await guideService.listAdminGuides({
    status: req.query.status,
    type: req.query.type,
    language: req.query.language,
    specialty: req.query.specialty,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', guides });
});

const review = (action) =>
  catchAsync(async (req, res) => {
    const guide = await guideService.reviewGuide({
      guideId: req.params.guideId,
      actor: req.user,
      action,
      reason: req.body && req.body.reason,
      requestId: req.id,
    });
    res.status(httpStatus.OK).json({ status: 'success', guide });
  });

const verify = review('approve');
const reject = review('reject');
const suspend = review('suspend');

module.exports = { list, verify, reject, suspend };
