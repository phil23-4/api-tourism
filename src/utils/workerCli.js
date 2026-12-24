/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../config/config');
const logger = require('../config/logger');
const { runJob } = require('../services/workerJobs.service');

/**
 * Compatibility entry point for the legacy worker scripts. It always goes
 * through the shared leased runtime; the scheduler uses scripts/run-worker.js.
 */
const runWorkerCli = async (name, { options = {}, label = name, render = null } = {}) => {
  try {
    await mongoose.connect(config.mongoose.url, {
      serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
    });
    const outcome = await runJob(name, options);
    if (!outcome.acquired) {
      console.log(`${label}: another worker holds ${name}; skipping`);
      return outcome;
    }
    if (render) render(outcome.result);
    else console.log(`${label}: ${JSON.stringify(outcome.result)}`);
    if ((outcome.counts && outcome.counts.failed) || (outcome.counts && outcome.counts.deadLettered)) {
      process.exitCode = 1;
    }
    return outcome;
  } catch (error) {
    logger.error(`${label} failed`, { stack: error.stack });
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
};

module.exports = { runWorkerCli };
