const bookingService = require('./booking.service');
const { withLock } = require('../utils/jobLock');
const { recordJobFailure, recordJobRun } = require('../utils/jobHeartbeat');

const JOB_NAME = 'expire-booking-holds';
const LOCK_TTL_MS = 15 * 60 * 1000;

/**
 * Run one hold-expiry pass under the shared job lock. Per-item transaction
 * failures are accounted in the heartbeat; an unexpected job failure also
 * records a failed heartbeat before propagating.
 */
const run = async ({ limit = 100, now = new Date() } = {}) => {
  try {
    const outcome = await withLock(JOB_NAME, LOCK_TTL_MS, async () => {
      const stats = await bookingService.expireHoldsDetailed(limit, now);
      await recordJobRun(JOB_NAME, {
        checked: stats.checked,
        succeeded: stats.succeeded,
        failed: stats.failed,
        stale: stats.stale,
        summary: stats,
      });
      return stats;
    });
    return outcome;
  } catch (error) {
    await recordJobFailure(JOB_NAME, error).catch(() => {});
    throw error;
  }
};

module.exports = { JOB_NAME, LOCK_TTL_MS, run };
