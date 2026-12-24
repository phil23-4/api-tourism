const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { AuditEvent } = require('../models');

const list = catchAsync(async (req, res) => {
  const page = req.query.page || 1;
  const limit = req.query.limit || 25;
  const filter = {};
  ['action', 'resourceType', 'resourceId', 'batchId'].forEach((key) => {
    if (req.query[key]) filter[key] = req.query[key];
  });

  const [results, totalResults] = await Promise.all([
    AuditEvent.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    AuditEvent.countDocuments(filter),
  ]);

  res.status(httpStatus.OK).json({
    status: 'success',
    auditEvents: {
      results,
      page,
      limit,
      totalPages: Math.ceil(totalResults / limit),
      totalResults,
    },
  });
});

module.exports = { list };
