const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { notificationService } = require('../services');

const getPreferences = catchAsync(async (req, res) => {
  const preferences = await notificationService.getPreferences(req.user.id);
  res.status(httpStatus.OK).json({ status: 'success', preferences });
});

const updatePreferences = catchAsync(async (req, res) => {
  const preferences = await notificationService.updatePreferences(req.user.id, req.body);
  res.status(httpStatus.OK).json({ status: 'success', preferences });
});

const unsubscribe = catchAsync(async (req, res) => {
  await notificationService.unsubscribe(req.query.token);
  res
    .status(httpStatus.OK)
    .type('html')
    .send(
      '<!doctype html><html><body><h1>Email preferences updated</h1><p>You have been unsubscribed from the requested emails. You can change this at any time from your account preferences.</p></body></html>'
    );
});

module.exports = { getPreferences, updatePreferences, unsubscribe };
