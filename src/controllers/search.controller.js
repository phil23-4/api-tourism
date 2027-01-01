const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { discoveryService } = require('../services');

const autocomplete = catchAsync(async (req, res) => {
  const result = await discoveryService.autocomplete({
    q: req.query.q,
    limit: req.query.limit,
    type: req.query.type,
  });
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { autocomplete };
