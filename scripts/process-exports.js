/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const exportService = require('../src/services/export.service');
const { recordJobFailure, recordJobSuccess } = require('../src/utils/jobHeartbeat');
const { withLock } = require('../src/utils/jobLock');

const JOB_NAME = 'exports:process';

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    const outcome = await withLock(JOB_NAME, 15 * 60 * 1000, async () => {
      const expired = await exportService.cleanupExpired();
      const exports = await exportService.processQueued();
      return { expired, exports };
    });
    if (!outcome.acquired) {
      console.log('Exports worker already running');
      return;
    }
    await recordJobSuccess(JOB_NAME);
    console.log(`Admin exports: ${JSON.stringify(outcome.result)}`);
  } catch (error) {
    await recordJobFailure(JOB_NAME, error);
    throw error;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  logger.error('Exports worker failed', { stack: error.stack });
  process.exit(1);
});
