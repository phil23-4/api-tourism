const httpStatus = require('http-status');
const config = require('../../config/config');
const ApiError = require('../../utils/ApiError');

let client;

const getClient = () => {
  if (!config.payments.stripe.secretKey) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      'Stripe is not configured',
      true,
      '',
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    );
  }
  if (!client) {
    // Loaded lazily so the application can boot without Stripe credentials.
    // eslint-disable-next-line global-require
    const Stripe = require('stripe');
    client = new Stripe(config.payments.stripe.secretKey);
  }
  return client;
};

const mapIntentStatus = (status) => {
  switch (status) {
    case 'requires_payment_method':
    case 'requires_confirmation':
      return 'requires_payment';
    case 'requires_action':
      return 'requires_action';
    case 'processing':
      return 'processing';
    case 'requires_capture':
      return 'requires_capture';
    case 'succeeded':
      return 'succeeded';
    case 'canceled':
      return 'cancelled';
    default:
      return 'processing';
  }
};

const mapRefundStatus = (status) => {
  switch (status) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
    case 'canceled':
      return 'failed';
    default:
      return 'pending';
  }
};

const normalizeIntent = (intent) => ({
  providerPaymentId: intent.id,
  providerChargeId: typeof intent.latest_charge === 'string' ? intent.latest_charge : null,
  providerStatus: intent.status,
  status: mapIntentStatus(intent.status),
  amountMinor: intent.amount,
  currency: intent.currency ? intent.currency.toUpperCase() : null,
  amountReceivedMinor: intent.amount_received,
  amountCapturableMinor: intent.amount_capturable,
  clientSecret: intent.client_secret || null,
  failureCode: intent.last_payment_error ? intent.last_payment_error.code : null,
  failureMessage: intent.last_payment_error ? intent.last_payment_error.message : null,
  raw: intent,
});

const createPayment = async ({ payment, user }) => {
  const stripe = getClient();
  const giftCardOrderId = payment.metadata && payment.metadata.giftCardOrderId;
  const metadata = giftCardOrderId
    ? { giftCardOrderId: String(giftCardOrderId), reference: payment.reference }
    : {
        paymentId: payment._id.toString(),
        bookingId: payment.booking.toString(),
        reference: payment.reference,
      };
  const intent = await stripe.paymentIntents.create(
    {
      amount: payment.amountMinor,
      currency: payment.currency.toLowerCase(),
      capture_method: payment.captureMethod || config.payments.stripe.captureMethod,
      automatic_payment_methods: { enabled: true },
      description: giftCardOrderId
        ? `Gift card order ${payment.reference}`
        : `Booking ${payment.booking} (${payment.reference})`,
      metadata,
      ...(user && user.email ? { receipt_email: user.email } : {}),
    },
    { idempotencyKey: payment.providerIdempotencyKey || `payment-intent:${payment._id}` }
  );

  return {
    ...normalizeIntent(intent),
    redirectUrl: null,
    instructions: null,
  };
};

const retrievePayment = async (payment) => {
  if (!payment.providerPaymentId) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'This payment has no Stripe PaymentIntent to check',
      true,
      '',
      'PAYMENT_NOT_SYNCABLE'
    );
  }
  const stripe = getClient();
  const intent = await stripe.paymentIntents.retrieve(payment.providerPaymentId);
  return normalizeIntent(intent);
};

const capturePayment = async (payment, amountMinor) => {
  if (!payment.providerPaymentId) {
    throw new ApiError(httpStatus.CONFLICT, 'Payment has no provider reference', true, '', 'PAYMENT_NOT_CAPTURABLE');
  }
  const stripe = getClient();
  const intent = await stripe.paymentIntents.capture(
    payment.providerPaymentId,
    { amount_to_capture: amountMinor },
    { idempotencyKey: `capture:${payment._id}` }
  );
  return normalizeIntent(intent);
};

const cancelPayment = async (payment) => {
  if (!payment.providerPaymentId) return null;
  const stripe = getClient();
  const intent = await stripe.paymentIntents.cancel(
    payment.providerPaymentId,
    {},
    { idempotencyKey: `cancel:${payment._id}` }
  );
  return normalizeIntent(intent);
};

const refundPayment = async ({ payment, refund, amountMinor }) => {
  const stripe = getClient();
  const stripeRefund = await stripe.refunds.create(
    {
      payment_intent: payment.providerPaymentId,
      amount: amountMinor,
      reason: 'requested_by_customer',
      metadata: {
        refundId: refund._id.toString(),
        paymentId: payment._id.toString(),
        bookingId: payment.booking.toString(),
      },
    },
    { idempotencyKey: refund.providerIdempotencyKey || `refund:${refund._id}` }
  );

  return {
    providerRefundId: stripeRefund.id,
    providerStatus: stripeRefund.status,
    status: mapRefundStatus(stripeRefund.status),
    amountMinor: stripeRefund.amount,
    raw: stripeRefund,
  };
};

const retrieveRefund = async (refund) => {
  const stripe = getClient();
  const stripeRefund = await stripe.refunds.retrieve(refund.providerRefundId);
  return {
    providerRefundId: stripeRefund.id,
    providerStatus: stripeRefund.status,
    status: mapRefundStatus(stripeRefund.status),
    amountMinor: stripeRefund.amount,
    raw: stripeRefund,
  };
};

const createTransfer = async ({ payout, providerAccountId }) => {
  const stripe = getClient();
  const transfer = await stripe.transfers.create(
    {
      amount: payout.amountMinor,
      currency: payout.currency.toLowerCase(),
      destination: providerAccountId,
      metadata: {
        payoutId: payout._id.toString(),
        recipientId: payout.recipient.toString(),
        reference: payout.reference,
      },
    },
    { idempotencyKey: `transfer:${payout._id}` }
  );
  return {
    providerTransferId: transfer.id,
    providerStatus: transfer.status || 'paid',
    status: transfer.status === 'failed' ? 'failed' : 'paid',
    raw: transfer,
  };
};

const mapConnectAccount = (account) => {
  const requirements = account.requirements || {};
  const currentlyDue = requirements.currently_due || [];
  const pastDue = requirements.past_due || [];
  const disabledReason = requirements.disabled_reason || null;
  const onboardingComplete = Boolean(account.payouts_enabled && account.charges_enabled && account.details_submitted);
  let status = 'onboarding';
  if (account.deleted) status = 'disabled';
  else if (onboardingComplete && !disabledReason && !currentlyDue.length && !pastDue.length) {
    status = 'active';
  } else if (disabledReason || pastDue.length || (account.details_submitted && requirements.currently_due)) {
    status = 'restricted';
  } else if (!account.details_submitted) {
    status = 'onboarding';
  } else {
    status = 'restricted';
  }
  return {
    providerAccountId: account.id,
    status,
    onboardingComplete,
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    detailsSubmitted: Boolean(account.details_submitted),
    requirementsDue: currentlyDue,
    requirementsPastDue: pastDue,
    disabledReason,
  };
};

const createConnectAccount = async ({ user, email, country }) => {
  const stripe = getClient();
  const account = await stripe.accounts.create(
    {
      type: 'express',
      country,
      email,
      capabilities: { transfers: { requested: true } },
      metadata: { userId: user.id.toString() },
    },
    { idempotencyKey: `connect-account:${user.id}` }
  );
  return { ...mapConnectAccount(account), raw: account };
};

const createConnectAccountLink = async ({ providerAccountId, refreshUrl, returnUrl }) => {
  const stripe = getClient();
  const link = await stripe.accountLinks.create({
    account: providerAccountId,
    refresh_url: refreshUrl,
    return_url: returnUrl,
    type: 'account_onboarding',
  });
  return {
    url: link.url,
    expiresAt: link.expires_at ? new Date(link.expires_at * 1000) : null,
    raw: link,
  };
};

const retrieveConnectAccount = async (providerAccountId) => {
  const stripe = getClient();
  const account = await stripe.accounts.retrieve(providerAccountId);
  return { ...mapConnectAccount(account), raw: account };
};

const constructEvent = (rawBody, signature) => {
  if (!config.payments.stripe.webhookSecret) {
    throw new ApiError(
      httpStatus.SERVICE_UNAVAILABLE,
      'Stripe webhooks are not configured',
      true,
      '',
      'PAYMENT_WEBHOOK_NOT_CONFIGURED'
    );
  }
  // Signature verification does not call the Stripe API, so it must work even
  // when the secret key is absent (for example, a webhook-only deployment).
  if (!client) {
    // eslint-disable-next-line global-require
    const Stripe = require('stripe');
    client = new Stripe(config.payments.stripe.secretKey || 'sk_test_webhook_verification_only');
  }
  const stripe = client;
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, config.payments.stripe.webhookSecret);
  } catch (error) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Invalid Stripe webhook signature: ${error.message}`,
      true,
      '',
      'PAYMENT_WEBHOOK_INVALID_SIGNATURE'
    );
  }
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
  mapConnectAccount,
  constructEvent,
  mapIntentStatus,
  mapRefundStatus,
  getClient,
};
