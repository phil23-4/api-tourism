/**
 * Small, explicit fault controls for provider failure-path tests.
 *
 * They let a test distinguish "the provider never accepted the request" from
 * "the provider accepted it but the caller lost the response".
 */

const providerTimeoutError = () => {
  const error = new Error('Simulated provider timeout');
  error.code = 'ETIMEDOUT';
  return error;
};

const failBeforeProviderAccepts = () => Promise.reject(providerTimeoutError());

const succeedThenLoseResponse = async (operation) => {
  const result = await operation();
  const error = providerTimeoutError();
  error.message = 'Simulated provider response lost after success';
  error.code = 'PROVIDER_RESPONSE_LOST';
  error.providerResult = result;
  throw error;
};

const deliverConcurrently = (deliver, count = 2) => {
  if (!Number.isInteger(count) || count < 2) {
    throw new Error('Duplicate delivery needs at least two concurrent attempts');
  }
  return Promise.all(Array.from({ length: count }, (_, index) => deliver(index)));
};

module.exports = {
  providerTimeoutError,
  failBeforeProviderAccepts,
  succeedThenLoseResponse,
  deliverConcurrently,
};
