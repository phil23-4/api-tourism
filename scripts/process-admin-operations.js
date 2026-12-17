/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const bulkOperationService = require('../src/services/bulkOperation.service');
const approvalService = require('../src/services/approval.service');
const { recordJobFailure, recordJobSuccess } = require('../src/utils/jobHeartbeat');
const { withLock } = require('../src/utils/jobLock');

const JOB_NAME = 'operations:process';

const run = async () => {
  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    const outcome = await withLock(JOB_NAME, 15 * 60 * 1000, async () => {
      const expiredApprovals = await approvalService.expirePending();
      const operations = await bulkOperationService.processQueued();
      return { expiredApprovals, operations };
    });
    if (!outcome.acquired) {
      console.log('Operations worker already running');
      return;
    }
    await recordJobSuccess(JOB_NAME);
    console.log(`Admin operations: ${JSON.stringify(outcome.result)}`);
  } catch (error) {
    await recordJobFailure(JOB_NAME, error);
    throw error;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  logger.error('Admin operations worker failed', { stack: error.stack });
  process.exit(1);
});
