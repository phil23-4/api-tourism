const httpStatus = require('http-status');
const pick = require('../utils/pick');
const catchAsync = require('../utils/catchAsync');
const { AuditEvent } = require('../models');

const list = catchAsync(async (req, res) => {
  const filter = {};
  ['action', 'resourceType', 'resourceId', 'batchId'].forEach((key) => {
    if (req.query[key]) filter[key] = req.query[key];
  });
  const options = pick(req.query, ['sortBy', 'limit', 'page', 'cursor', 'pagination']);
  // Preserve the endpoint's historical defaults: newest first and 25 per page.
  if (!options.sortBy) options.sortBy = '-createdAt';
  if (!options.limit) options.limit = 25;
  const auditEvents = await AuditEvent.paginate(filter, options);

  res.status(httpStatus.OK).json({ status: 'success', auditEvents });
});

module.exports = { list };
