const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { apiClientService } = require('../services');

const token = catchAsync(async (req, res) => {
  let clientId = req.body.client_id;
  let clientSecret = req.body.client_secret;
  const authorization = req.get('authorization');
  if (authorization && /^Basic\s+/i.test(authorization)) {
    const decoded = Buffer.from(authorization.replace(/^Basic\s+/i, '').trim(), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator > 0) {
      clientId = decoded.slice(0, separator);
      clientSecret = decoded.slice(separator + 1);
    }
  }
  const result = await apiClientService.issueToken({
    clientId,
    clientSecret,
    scopes: req.body.scope,
  });
  res.set('Cache-Control', 'no-store');
  res.status(httpStatus.OK).json(result);
});

module.exports = { token };
