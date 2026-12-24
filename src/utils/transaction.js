const mongoose = require('mongoose');

/**
 * Run a MongoDB transaction and always close its session.
 *
 * `withTransaction` may retry the callback after a transient write conflict,
 * so callbacks must be idempotent and derive all state from the supplied
 * session rather than external in-memory values.
 */
const withTransaction = async (callback) => {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => callback(session));
  } finally {
    await session.endSession();
  }
};

module.exports = { withTransaction };
