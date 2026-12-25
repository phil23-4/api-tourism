const config = require('../config/config');
const logger = require('../config/logger');
const { runDueJobs } = require('./workerJobs.service');

/**
 * The API process can be deployed without a platform cron. This scheduler
 * triggers the same leased worker runtime the cron entry point uses, so
 * exports and notifications are still processed. Job leases keep concurrent
 * triggers (multiple API instances or an external cron) safe.
 */
const createWorkerScheduler = ({
  runDue = runDueJobs,
  intervalMs = config.worker.inProcessIntervalMs,
  log = logger,
  now = () => new Date(),
} = {}) => {
  let timer = null;
  let stopped = true;
  let cycle = null;
  let lastSummary = null;

  const runCycle = async () => {
    if (cycle) return cycle;
    const current = (async () => {
      try {
        const summary = await runDue({ now: now() });
        lastSummary = summary;
        if (summary && summary.failed > 0) {
          log.error(`In-process worker cycle completed with ${summary.failed} failed job(s)`, {
            selected: summary.selected,
          });
        }
        return summary;
      } catch (error) {
        log.error('In-process worker cycle failed', { stack: error.stack });
        return null;
      }
    })();
    cycle = current;
    try {
      return await current;
    } finally {
      if (cycle === current) cycle = null;
    }
  };

  const schedule = (delay) => {
    if (stopped) return;
    timer = setTimeout(async () => {
      timer = null;
      await runCycle();
      schedule(intervalMs);
    }, delay);
    if (timer.unref) timer.unref();
  };

  const start = () => {
    if (!stopped) return false;
    stopped = false;
    schedule(0);
    return true;
  };

  const stop = async () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (cycle) await cycle.catch(() => {});
  };

  return {
    start,
    stop,
    runCycle,
    isRunning: () => !stopped,
    getLastSummary: () => lastSummary,
  };
};

const defaultScheduler = createWorkerScheduler();

const startWorkerScheduler = () => {
  if (!config.worker.inProcessEnabled) {
    logger.info('In-process worker scheduler disabled');
    return false;
  }
  const started = defaultScheduler.start();
  if (started) {
    logger.info(`In-process worker scheduler started (every ${config.worker.inProcessIntervalMs / 1000}s)`);
  }
  return started;
};

const stopWorkerScheduler = () => defaultScheduler.stop();

module.exports = {
  createWorkerScheduler,
  startWorkerScheduler,
  stopWorkerScheduler,
  defaultScheduler,
};
