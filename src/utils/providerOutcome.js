const DEFINITIVE_ERROR_CODES = new Set([
  'PAYMENT_PROVIDER_NOT_CONFIGURED',
  'PAYMENT_PROVIDER_REFUND_UNSUPPORTED',
  'PAYMENT_PROVIDER_PAYOUT_UNSUPPORTED',
]);

const NETWORK_ERROR_CODES = new Set([
  'ABORT_ERR',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/**
 * An ambiguous error may have happened after the provider accepted a request.
 * Callers must keep the local attempt and reconcile instead of creating a new
 * operation. Clearly rejected inputs and authentication/configuration errors
 * are not ambiguous.
 */
const isAmbiguousProviderError = (error) => {
  if (!error) return false;
  if (typeof error.providerOutcomeUnknown === 'boolean') return error.providerOutcomeUnknown;
  if (error.errorCode && DEFINITIVE_ERROR_CODES.has(error.errorCode)) return false;
  if (
    error.type &&
    ['StripeCardError', 'StripeInvalidRequestError', 'StripeAuthenticationError', 'StripePermissionError'].includes(
      error.type
    )
  ) {
    return false;
  }

  const status = error.statusCode || error.status;
  if (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408 && status !== 429) return false;
  if (status === 408 || status === 429 || (Number.isInteger(status) && status >= 500)) return true;
  if (error.type === 'StripeConnectionError' || error.type === 'StripeAPIError') return true;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  if (NETWORK_ERROR_CODES.has(error.code)) return true;

  // Unknown errors raised by a provider client are treated conservatively:
  // the provider may already have accepted the request even though the
  // response did not reach us.
  return true;
};

module.exports = { isAmbiguousProviderError };
