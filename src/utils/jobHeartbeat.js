const { JobHeartbeat } = require('../models');

const recordJobSuccess = (name) =>
  JobHeartbeat.findOneAndUpdate(
    { name },
    { $set: { lastSuccessAt: new Date(), lastError: null } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

const recordJobFailure = (name, error) =>
  JobHeartbeat.findOneAndUpdate(
    { name },
    {
      $set: {
        lastErrorAt: new Date(),
        lastError: String((error && error.message) || error || 'Unknown error').slice(0, 500),
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

module.exports = { recordJobSuccess, recordJobFailure };
