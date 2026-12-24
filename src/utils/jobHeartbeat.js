const { JobHeartbeat } = require('../models');

const runFields = ({
  checked,
  claimed,
  succeeded = 0,
  failed = 0,
  retrying = 0,
  deadLettered = 0,
  stale = 0,
  summary = null,
} = {}) => {
  const claimedCount = claimed === undefined ? checked || 0 : claimed;
  return {
    lastRunAt: new Date(),
    itemsChecked: claimedCount,
    itemsClaimed: claimedCount,
    itemsSucceeded: succeeded,
    itemsFailed: failed,
    itemsRetrying: retrying,
    itemsDeadLettered: deadLettered,
    staleWorkCount: stale,
    lastRunSummary: summary,
  };
};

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
const recordJobRun = (name, counts = {}) => {
  const {
    checked,
    claimed = checked || 0,
    succeeded = 0,
    failed = 0,
    retrying = 0,
    deadLettered = 0,
    stale = 0,
    summary = null,
  } = counts;
  const recorded = { checked: claimed, claimed, succeeded, failed, retrying, deadLettered, stale, summary };
  if (failed > 0 || deadLettered > 0) {
    return recordJobFailure(
      name,
      new Error(
        `${failed} item(s) failed; ${retrying} retrying; ${deadLettered} dead-lettered; ${stale} stale work item(s) remain`
      ),
      recorded
    );
  }
  return recordJobSuccess(name, recorded);
};

module.exports = { recordJobSuccess, recordJobFailure, recordJobRun };
