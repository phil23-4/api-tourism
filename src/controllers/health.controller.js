const mongoose = require('mongoose');
const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { checkDatabase } = require('../utils/health');
const { setDatabaseReady } = require('../observability/metrics');

const health = (req, res) => {
  res.status(httpStatus.OK).json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    requestId: req.id,
  });
};

const ready = catchAsync(async (req, res) => {
  const database = await checkDatabase(mongoose.connection);
  setDatabaseReady(database.ready);
  res.status(database.ready ? httpStatus.OK : httpStatus.SERVICE_UNAVAILABLE).json({
    status: database.ready ? 'ok' : 'unavailable',
    database: database.state,
    timestamp: new Date().toISOString(),
    requestId: req.id,
  });
});

module.exports = { health, ready };
