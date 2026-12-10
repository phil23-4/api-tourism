const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Retry an async operation with a fixed delay between attempts.
 * @param {Function} fn - operation, receives the 1-based attempt number
 * @param {Object} [options]
 * @param {number} [options.retries] - total attempts
 * @param {number} [options.delayMs] - delay between attempts
 * @param {Function} [options.onRetry] - called with (error, failedAttempt)
 * @returns {Promise<*>}
 */
const retry = async (fn, { retries = 5, delayMs = 5000, onRetry = () => {} } = {}) => {
  const attempts = Math.max(1, Math.floor(retries));

  const attempt = async (number) => {
    try {
      return await fn(number);
    } catch (error) {
      if (number >= attempts) throw error;
      onRetry(error, number);
      await delay(delayMs);
      return attempt(number + 1);
    }
  };

  return attempt(1);
};

module.exports = retry;
