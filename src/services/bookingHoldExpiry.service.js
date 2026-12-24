const config = require('../config/config');
const { runJob } = require('./workerJobs.service');

const JOB_NAME = 'expire-booking-holds';
const LOCK_TTL_MS = config.worker.leaseSeconds * 1000;

const run = (options = {}) => runJob(JOB_NAME, options);

module.exports = { JOB_NAME, LOCK_TTL_MS, run };
