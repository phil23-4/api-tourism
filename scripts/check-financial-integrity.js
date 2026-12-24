/* eslint-disable no-console, no-restricted-syntax */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { runJob } = require('../src/services/workerJobs.service');

const JOB_NAME = 'financial:integrity';

const optionValue = (args, name) => {
  const prefix = `${name}=`;
  const value = args.find((arg) => arg.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
};

const run = async () => {
  const args = process.argv.slice(2);
  const currency = optionValue(args, '--currency');
  const limit = Number(optionValue(args, '--limit') || 50);
  const json = args.includes('--json');
  if (currency && !['USD', 'ZiG'].includes(currency)) throw new Error('--currency must be USD or ZiG');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('--limit must be between 1 and 100');

  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMS,
  });
  try {
    const outcome = await runJob(JOB_NAME, { currency, limit });
    if (!outcome.acquired) {
      console.log('Another financial integrity run is active; skipping');
      return;
    }
    const report = outcome.result;
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`Financial integrity report: ${report.ok ? 'OK' : 'ISSUES FOUND'}`);
      console.log(
        `Checked: ${report.summary.checked}; issues: ${report.summary.issueCount}; failed checks: ${report.summary.failedChecks}`
      );
      for (const [key, check] of Object.entries(report.checks)) {
        console.log(`- ${key}: ${check.ok ? 'ok' : `${check.issueCount} issue(s)`} (${check.checked} checked)`);
        for (const issue of check.issues.slice(0, 5)) {
          console.log(
            `    ${issue.code}/${issue.reason} ${issue.resourceType || ''} ${issue.resourceId || issue.currency || ''}`
          );
        }
      }
    }
    if (!report.ok) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Financial integrity check failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
