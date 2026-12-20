const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { jobsService } = require('../services');

const list = catchAsync(async (req, res) => {
  const result = await jobsService.listJobs({ status: req.query.status });
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

const get = catchAsync(async (req, res) => {
  const result = await jobsService.getJob(req.params.name);
  res.status(httpStatus.OK).json({ status: 'success', ...result });
});

module.exports = { list, get };
