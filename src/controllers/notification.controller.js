const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { notificationService } = require('../services');

const getPreferences = catchAsync(async (req, res) => {
  const preferences = await notificationService.getPreferences(req.user.id);
  res.status(httpStatus.OK).json({ status: 'success', preferences });
});

const updatePreferences = catchAsync(async (req, res) => {
  const preferences = await notificationService.updatePreferences(req.user.id, req.body, {
    actor: req.user,
    requestId: req.id,
  });
  res.status(httpStatus.OK).json({ status: 'success', preferences });
});

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character])
  );

const unsubscribeConfirmation = catchAsync(async (req, res) => {
  notificationService.verifyUnsubscribeToken(req.query.token);
  res
    .status(httpStatus.OK)
    .type('html')
    .send(
      `<!doctype html><html><body><h1>Confirm email unsubscribe</h1><p>Please confirm that you want to unsubscribe from these emails.</p><form method="post"><input type="hidden" name="token" value="${escapeHtml(
        req.query.token
      )}"><button type="submit">Confirm unsubscribe</button></form><p>This link expires shortly and can only be used once.</p></body></html>`
    );
});

const unsubscribe = catchAsync(async (req, res) => {
  await notificationService.unsubscribe(req.body.token);
  res
    .status(httpStatus.OK)
    .type('html')
    .send(
      '<!doctype html><html><body><h1>Email preferences updated</h1><p>You have been unsubscribed from the requested emails. You can change this at any time from your account preferences.</p></body></html>'
    );
});

module.exports = { getPreferences, updatePreferences, unsubscribeConfirmation, unsubscribe };
