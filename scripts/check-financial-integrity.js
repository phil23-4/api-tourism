/* eslint-disable no-console, no-restricted-syntax */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { withLock } = require('../src/utils/jobLock');
const { recordJobRun, recordJobFailure } = require('../src/utils/jobHeartbeat');
const financialIntegrityService = require('../src/services/financialIntegrity.service');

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
    const outcome = await withLock(JOB_NAME, 15 * 60 * 1000, async () => {
      const report = await financialIntegrityService.runFinancialIntegrityReport({ currency, limit });
      const checkEntries = Object.entries(report.checks);
      const failedChecks = checkEntries.filter(([, check]) => !check.ok);
      const summary = {
        ok: report.ok,
        generatedAt: report.generatedAt,
        currency: report.currency,
        issueCount: report.summary.issueCount,
        checks: Object.fromEntries(
          checkEntries.map(([key, check]) => [key, { ok: check.ok, checked: check.checked, issueCount: check.issueCount }])
        ),
      };
      await recordJobRun(JOB_NAME, {
        checked: checkEntries.length,
        succeeded: checkEntries.length - failedChecks.length,
        failed: failedChecks.length,
        stale: report.summary.issueCount,
        summary,
      });
      return report;
    });
    if (!outcome.acquired) {
      console.log('Another financial integrity run is active; skipping');
      return;
    }
    const { report } = { report: outcome.result };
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
  } catch (error) {
    await recordJobFailure(JOB_NAME, error).catch(() => {});
    throw error;
  } finally {
    await mongoose.disconnect();
  }
};

run().catch(async (error) => {
  logger.error('Financial integrity check failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
