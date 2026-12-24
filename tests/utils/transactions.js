const mongoose = require('mongoose');

/**
 * Run a database transaction on the test replica set.
 *
 * The callback can be invoked more than once for a transient transaction error,
 * so it must derive state from the supplied session rather than external writes.
 */
const withTransaction = async (callback, options = {}) => {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => callback(session), options);
  } finally {
    await session.endSession();
  }
};

module.exports = { withTransaction };
