/* eslint-disable no-console */
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const { JOB_NAMES, runJob, runDueJobs } = require('../src/services/workerJobs.service');

const optionValue = (args, name) => {
  const prefix = `${name}=`;
  const found = args.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
};

const main = async () => {
  const args = process.argv.slice(2);
  const job = optionValue(args, '--job');
  const force = args.includes('--all');
  if (args.includes('--list')) {
    console.log(JOB_NAMES.join('\n'));
    return;
  }
  if (job && !JOB_NAMES.includes(job)) throw new Error(`Unknown worker job: ${job}`);

  await mongoose.connect(config.mongoose.url, {
    serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs,
  });
  try {
    let summary;
    if (job) {
      const outcome = await runJob(job);
      summary = {
        selected: [job],
        results: [
          {
            name: job,
            ...outcome,
            failed: Boolean(outcome.counts && (outcome.counts.failed > 0 || outcome.counts.deadLettered > 0)),
          },
        ],
        failed: 0,
      };
      summary.failed = summary.results.filter((entry) => entry.failed).length;
    } else {
      summary = await runDueJobs({ force });
    }
    console.log(JSON.stringify(summary, null, 2));
    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

main().catch(async (error) => {
  logger.error('Scheduled worker failed', { stack: error.stack });
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
