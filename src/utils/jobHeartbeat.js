const { JobHeartbeat } = require('../models');

const runFields = ({ checked = 0, succeeded = 0, failed = 0, stale = 0, summary = null } = {}) => ({
  lastRunAt: new Date(),
  itemsChecked: checked,
  itemsSucceeded: succeeded,
  itemsFailed: failed,
  staleWorkCount: stale,
  lastRunSummary: summary,
});

const recordJobSuccess = (name, summary = {}) =>
  JobHeartbeat.findOneAndUpdate(
    { name },
    {
      $set: {
        lastSuccessAt: new Date(),
        lastError: null,
        lastRunStatus: (summary.stale || 0) > 0 ? 'succeeded_with_stale' : 'succeeded',
        ...runFields(summary),
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

const recordJobFailure = (name, error, summary = {}) =>
  JobHeartbeat.findOneAndUpdate(
    { name },
    {
      $set: {
        lastErrorAt: new Date(),
        lastError: String((error && error.message) || error || 'Unknown error').slice(0, 500),
        lastRunStatus: 'failed',
        ...runFields(summary),
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

/**
 * A financial job records its item counts. Any failed item prevents the run
 * from counting as a clean success and leaves the job in a degraded state.
 */
const recordJobRun = (name, { checked = 0, succeeded = 0, failed = 0, stale = 0, summary = null } = {}) => {
  const counts = { checked, succeeded, failed, stale, summary };
  if (failed > 0) {
    return recordJobFailure(name, new Error(`${failed} item(s) failed; ${stale} stale work item(s) remain`), counts);
  }
  return recordJobSuccess(name, counts);
};

module.exports = { recordJobSuccess, recordJobFailure, recordJobRun };
