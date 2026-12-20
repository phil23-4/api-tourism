const httpStatus = require('http-status');
const ApiError = require('../../utils/ApiError');
const stripeProvider = require('./stripe.provider');
const paynowProvider = require('./paynow.provider');

/**
 * Deterministic in-memory provider used by the test suite and by local
 * development when PAYMENTS_MOCK=true. It never performs network I/O.
 */
const intents = new Map();
const refunds = new Map();
const transfers = new Map();
const connectAccounts = new Map();

const keyForPayment = (payment) => payment._id.toString();

const normalize = (entry) => ({
  providerPaymentId: entry.providerPaymentId,
  providerChargeId: entry.providerChargeId || null,
  providerStatus: entry.providerStatus,
  status: entry.status,
  amountMinor: entry.amountMinor,
  amountReceivedMinor: entry.amountReceivedMinor || 0,
  amountCapturableMinor: entry.amountCapturableMinor || 0,
  clientSecret: entry.clientSecret || null,
  failureCode: entry.failureCode || null,
  failureMessage: entry.failureMessage || null,
  raw: entry,
});

const createPayment = async ({ payment }) => {
  const providerPaymentId = payment.provider === 'stripe' ? `mock_pi_${payment._id}` : `mock_paynow_${payment._id}`;
  const status = payment.provider === 'paynow' ? 'requires_action' : 'requires_payment';
  const entry = {
    providerPaymentId,
    providerStatus: payment.provider === 'paynow' ? 'ok' : 'requires_payment_method',
    status,
    amountMinor: payment.amountMinor,
    amountReceivedMinor: 0,
    amountCapturableMinor: 0,
    providerReference: payment.reference,
    clientSecret: payment.provider === 'stripe' ? `mock_pi_${payment._id}_secret_test` : null,
  };
  intents.set(keyForPayment(payment), entry);

  if (payment.provider === 'paynow') {
    const isExpress = ['ecocash', 'onemoney', 'innbucks'].includes(payment.method);
    const isInnbucks = payment.method === 'innbucks';
    let instructions = null;
    if (isExpress) {
      instructions = isInnbucks
        ? 'Open the mock InnBucks app with the authorization code.'
        : 'Approve the mock payment prompt on your phone.';
    }
    return {
      ...normalize(entry),
      clientSecret: null,
      pollUrl: `https://mock.paynow.local/poll/${payment._id}`,
      redirectUrl: isExpress ? null : `https://mock.paynow.local/pay/${payment._id}`,
      instructions,
      authorizationCode: isInnbucks ? `MOCKINN${payment._id}` : null,
      authorizationExpires: isInnbucks ? '31-Dec-2026 23:59' : null,
    };
  }

  return {
    ...normalize(entry),
    clientSecret: entry.clientSecret,
    redirectUrl: null,
    instructions: null,
  };
};

const requireIntent = (payment) => {
  const entry = intents.get(keyForPayment(payment));
  if (!entry) {
    throw new ApiError(httpStatus.CONFLICT, 'Mock payment intent not found', true, '', 'PAYMENT_NOT_SYNCABLE');
  }
  return entry;
};

const retrievePayment = async (payment) => normalize(requireIntent(payment));

const capturePayment = async (payment, amountMinor) => {
  const entry = requireIntent(payment);
  entry.status = 'succeeded';
  entry.providerStatus = 'succeeded';
  entry.amountCapturableMinor = 0;
  entry.amountReceivedMinor = amountMinor || entry.amountMinor;
  entry.providerChargeId = `mock_ch_${payment._id}`;
  return {
    ...normalize(entry),
    amountMinor: payment.amountMinor,
  };
};

const cancelPayment = async (payment) => {
  const entry = requireIntent(payment);
  entry.status = 'cancelled';
  entry.providerStatus = 'canceled';
  return normalize(entry);
};

const refundPayment = async ({ payment, refund, amountMinor }) => {
  const providerRefundId = `mock_re_${refund._id}`;
  const entry = {
    providerRefundId,
    providerStatus: 'succeeded',
    status: 'succeeded',
    amountMinor,
    payment: payment._id,
  };
  refunds.set(providerRefundId, entry);
  return { ...entry, raw: entry };
};

const retrieveRefund = async (refund) => {
  const entry = refunds.get(refund.providerRefundId);
  if (!entry) {
    throw new ApiError(httpStatus.CONFLICT, 'Mock refund not found', true, '', 'PAYMENT_REFUND_NOT_FOUND');
  }
  return { ...entry, raw: entry };
};

const createTransfer = async ({ payout, providerAccountId }) => {
  const providerTransferId = `mock_tr_${payout._id}`;
  const entry = { providerTransferId, providerStatus: 'paid', status: 'paid', destination: providerAccountId };
  transfers.set(providerTransferId, entry);
  return { ...entry, raw: entry };
};

const createConnectAccount = async ({ user, email, country }) => {
  const providerAccountId = `mock_acct_${user.id || user._id}`;
  const entry = {
    id: providerAccountId,
    object: 'account',
    type: 'express',
    country,
    email: email || null,
    payouts_enabled: false,
    charges_enabled: false,
    details_submitted: false,
    requirements: {
      currently_due: ['external_account'],
      past_due: [],
      disabled_reason: null,
    },
    metadata: { userId: String(user.id || user._id) },
  };
  connectAccounts.set(providerAccountId, entry);
  return { ...stripeProvider.mapConnectAccount(entry), raw: entry };
};

const createConnectAccountLink = async ({ providerAccountId }) => ({
  url: `https://mock.stripe.local/connect/onboarding/${providerAccountId}`,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  raw: { account: providerAccountId },
});

const retrieveConnectAccount = async (providerAccountId) => {
  const entry = connectAccounts.get(providerAccountId);
  if (!entry) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Mock Connect account not found', true, '', 'PAYOUT_ACCOUNT_NOT_FOUND');
  }
  return { ...stripeProvider.mapConnectAccount(entry), raw: entry };
};

/**
 * Test/development helper: move a mock intent to a terminal state so the
 * reconciliation path can be exercised without a live gateway.
 */
const setPaymentStatus = (payment, status, extra = {}) => {
  const entry = requireIntent(payment);
  Object.assign(entry, { status, providerStatus: status, ...extra });
  return normalize(entry);
};

const reset = () => {
  intents.clear();
  refunds.clear();
  transfers.clear();
  connectAccounts.clear();
};

module.exports = {
  createPayment,
  retrievePayment,
  capturePayment,
  cancelPayment,
  refundPayment,
  retrieveRefund,
  createTransfer,
  createConnectAccount,
  createConnectAccountLink,
  retrieveConnectAccount,
  constructEvent: stripeProvider.constructEvent,
  parseWebhook: paynowProvider.parseWebhook,
  setPaymentStatus,
  reset,
};
