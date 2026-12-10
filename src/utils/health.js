/**
 * Check database readiness for the /ready probe.
 * A ready database is connected and answers an admin ping.
 *
 * @param {Object} connection - Mongoose connection
 * @returns {Promise<{ready: boolean, state: string}>}
 */
const checkDatabase = async (connection) => {
  if (!connection || connection.readyState !== 1) {
    return { ready: false, state: 'disconnected' };
  }

  try {
    await connection.db.admin().ping();
    return { ready: true, state: 'connected' };
  } catch (error) {
    return { ready: false, state: 'unreachable' };
  }
};

module.exports = { checkDatabase };
