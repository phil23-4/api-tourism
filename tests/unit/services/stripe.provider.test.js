const Stripe = require('stripe');
const config = require('../../../src/config/config');

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({
    paymentIntents: {
      create: jest.fn(),
      retrieve: jest.fn(),
      capture: jest.fn(),
      cancel: jest.fn(),
    },
    refunds: {
      create: jest.fn(),
      retrieve: jest.fn(),
    },
    transfers: {
      create: jest.fn(),
    },
    accounts: {
      create: jest.fn(),
      retrieve: jest.fn(),
    },
    accountLinks: {
      create: jest.fn(),
    },
    webhooks: {
      constructEvent: jest.fn(),
    },
  }))
);

config.payments.stripe.secretKey = 'sk_test_unit';
config.payments.stripe.webhookSecret = 'whsec_test_unit';
config.payments.stripe.captureMethod = 'automatic';

const stripeProvider = require('../../../src/services/payments/stripe.provider');

stripeProvider.getClient();
const client = Stripe.mock.results[0].value;

const payment = {
  _id: 'payment-1',
  reference: 'PAY-1',
  booking: 'booking-1',
  amountMinor: 20000,
  currency: 'USD',
  providerPaymentId: 'pi_1',
  providerChargeId: 'ch_1',
  captureMethod: 'automatic',
};

describe('stripe.provider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('maps PaymentIntent and refund statuses', () => {
    expect(stripeProvider.mapIntentStatus('requires_payment_method')).toBe('requires_payment');
    expect(stripeProvider.mapIntentStatus('requires_confirmation')).toBe('requires_payment');
    expect(stripeProvider.mapIntentStatus('requires_action')).toBe('requires_action');
    expect(stripeProvider.mapIntentStatus('processing')).toBe('processing');
    expect(stripeProvider.mapIntentStatus('requires_capture')).toBe('requires_capture');
    expect(stripeProvider.mapIntentStatus('succeeded')).toBe('succeeded');
    expect(stripeProvider.mapIntentStatus('canceled')).toBe('cancelled');
    expect(stripeProvider.mapIntentStatus('unexpected')).toBe('processing');

    expect(stripeProvider.mapRefundStatus('succeeded')).toBe('succeeded');
    expect(stripeProvider.mapRefundStatus('failed')).toBe('failed');
    expect(stripeProvider.mapRefundStatus('canceled')).toBe('failed');
    expect(stripeProvider.mapRefundStatus('pending')).toBe('pending');
  });

  test('creates a PaymentIntent with metadata, idempotency, and normalized status', async () => {
    client.paymentIntents.create.mockResolvedValue({
      id: 'pi_new',
      status: 'requires_payment_method',
      amount: 20000,
      amount_received: 0,
      amount_capturable: 0,
      client_secret: 'pi_new_secret',
      latest_charge: null,
    });

    const result = await stripeProvider.createPayment({
      payment,
      user: { email: 'traveller@example.com' },
    });

    expect(result).toMatchObject({
      providerPaymentId: 'pi_new',
      status: 'requires_payment',
      clientSecret: 'pi_new_secret',
    });
    expect(client.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 20000,
        currency: 'usd',
        capture_method: 'automatic',
        receipt_email: 'traveller@example.com',
        metadata: expect.objectContaining({ paymentId: 'payment-1', bookingId: 'booking-1' }),
      }),
      { idempotencyKey: 'payment-intent:payment-1' }
    );
  });

  test('retrieves, captures, and cancels a PaymentIntent', async () => {
    client.paymentIntents.retrieve.mockResolvedValue({
      id: 'pi_1',
      status: 'requires_capture',
      amount: 20000,
      amount_received: 0,
      amount_capturable: 20000,
      latest_charge: null,
    });

    const retrieved = await stripeProvider.retrievePayment(payment);
    expect(retrieved).toMatchObject({ status: 'requires_capture', amountMinor: 20000 });
    expect(client.paymentIntents.retrieve).toHaveBeenCalledWith('pi_1');

    client.paymentIntents.capture.mockResolvedValue({
      id: 'pi_1',
      status: 'succeeded',
      amount: 20000,
      amount_received: 20000,
      amount_capturable: 0,
      latest_charge: 'ch_1',
    });
    const captured = await stripeProvider.capturePayment(payment, 20000);
    expect(captured).toMatchObject({ status: 'succeeded', amountReceivedMinor: 20000 });
    expect(client.paymentIntents.capture).toHaveBeenCalledWith(
      'pi_1',
      { amount_to_capture: 20000 },
      { idempotencyKey: 'capture:payment-1' }
    );

    client.paymentIntents.cancel.mockResolvedValue({
      id: 'pi_1',
      status: 'canceled',
      amount: 20000,
      amount_received: 0,
      amount_capturable: 0,
    });
    const cancelled = await stripeProvider.cancelPayment(payment);
    expect(cancelled.status).toBe('cancelled');
  });

  test('refunds a payment and retrieves refund state', async () => {
    client.refunds.create.mockResolvedValue({ id: 're_1', status: 'succeeded', amount: 5000 });
    const refund = await stripeProvider.refundPayment({
      payment,
      refund: { _id: 'refund-1' },
      amountMinor: 5000,
    });

    expect(refund).toMatchObject({ providerRefundId: 're_1', status: 'succeeded', amountMinor: 5000 });
    expect(client.refunds.create).toHaveBeenCalledWith(expect.objectContaining({ payment_intent: 'pi_1', amount: 5000 }), {
      idempotencyKey: 'refund:refund-1',
    });

    client.refunds.retrieve.mockResolvedValue({ id: 're_1', status: 'failed', amount: 5000 });
    const retrieved = await stripeProvider.retrieveRefund({ providerRefundId: 're_1' });
    expect(retrieved.status).toBe('failed');
  });

  test('creates a Connect transfer', async () => {
    client.transfers.create.mockResolvedValue({ id: 'tr_1', status: 'paid' });
    const transfer = await stripeProvider.createTransfer({
      payout: { _id: 'payout-1', amountMinor: 5000, currency: 'USD', recipient: 'user-1', reference: 'PO-1' },
      providerAccountId: 'acct_1',
    });

    expect(transfer).toMatchObject({ providerTransferId: 'tr_1', status: 'paid' });
    expect(client.transfers.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 5000, currency: 'usd', destination: 'acct_1' }),
      { idempotencyKey: 'transfer:payout-1' }
    );
  });

  test('creates a Connect Express account, onboarding link, and maps account state', async () => {
    client.accounts.create.mockResolvedValue({
      id: 'acct_new',
      payouts_enabled: false,
      charges_enabled: false,
      details_submitted: false,
      requirements: { currently_due: ['external_account'], past_due: [], disabled_reason: null },
    });
    const account = await stripeProvider.createConnectAccount({
      user: { id: 'user-1' },
      email: 'guide@example.com',
      country: 'ZW',
    });
    expect(account).toMatchObject({
      providerAccountId: 'acct_new',
      status: 'onboarding',
      onboardingComplete: false,
    });
    expect(client.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'express',
        country: 'ZW',
        email: 'guide@example.com',
        capabilities: { transfers: { requested: true } },
      }),
      { idempotencyKey: 'connect-account:user-1' }
    );

    client.accountLinks.create.mockResolvedValue({
      url: 'https://connect.stripe.com/setup/e/acct_new',
      expires_at: 1797500000,
    });
    const link = await stripeProvider.createConnectAccountLink({
      providerAccountId: 'acct_new',
      refreshUrl: 'https://app.example.com/refresh',
      returnUrl: 'https://app.example.com/return',
    });
    expect(link.url).toBe('https://connect.stripe.com/setup/e/acct_new');
    expect(link.expiresAt).toBeInstanceOf(Date);
    expect(client.accountLinks.create).toHaveBeenCalledWith({
      account: 'acct_new',
      refresh_url: 'https://app.example.com/refresh',
      return_url: 'https://app.example.com/return',
      type: 'account_onboarding',
    });

    client.accounts.retrieve.mockResolvedValue({
      id: 'acct_new',
      payouts_enabled: true,
      charges_enabled: true,
      details_submitted: true,
      requirements: { currently_due: [], past_due: [], disabled_reason: null },
    });
    const retrieved = await stripeProvider.retrieveConnectAccount('acct_new');
    expect(retrieved).toMatchObject({
      status: 'active',
      onboardingComplete: true,
      payoutsEnabled: true,
      chargesEnabled: true,
    });

    expect(
      stripeProvider.mapConnectAccount({
        id: 'acct_restricted',
        payouts_enabled: false,
        charges_enabled: true,
        details_submitted: true,
        requirements: { currently_due: [], past_due: ['bank_account'], disabled_reason: null },
      })
    ).toMatchObject({ status: 'restricted', requirementsPastDue: ['bank_account'] });
  });

  test('verifies a webhook signature and rejects an invalid one', () => {
    client.webhooks.constructEvent.mockReturnValue({ id: 'evt_1', type: 'payment_intent.succeeded' });
    expect(stripeProvider.constructEvent(Buffer.from('{}'), 'sig')).toEqual({
      id: 'evt_1',
      type: 'payment_intent.succeeded',
    });

    const error = new Error('No signatures found matching the expected signature for payload');
    client.webhooks.constructEvent.mockImplementationOnce(() => {
      throw error;
    });
    expect(() => stripeProvider.constructEvent(Buffer.from('{}'), 'bad')).toThrow('Invalid Stripe webhook signature');
  });
});
