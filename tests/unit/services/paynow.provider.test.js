const crypto = require('crypto');
const config = require('../../../src/config/config');
const paynowProvider = require('../../../src/services/payments/paynow.provider');

const integrationKey = 'test-paynow-integration-key';
const originalFetch = global.fetch;
const originalPaynow = { ...config.payments.paynow };

const sign = (values, key = integrationKey) =>
  crypto
    .createHash('sha512')
    .update(`${values.join('')}${key}`)
    .digest('hex')
    .toUpperCase();

const signedForm = (fields, key = integrationKey) => {
  const hash = sign(
    fields.map(([, value]) => value),
    key
  );
  return new URLSearchParams({ ...Object.fromEntries(fields), hash }).toString();
};

describe('paynow.provider', () => {
  beforeEach(() => {
    Object.assign(config.payments.paynow, originalPaynow, {
      integrationId: '12345',
      integrationKey,
      baseUrl: 'https://paynow.test/interface',
      returnUrl: 'https://app.test/return',
      resultUrl: 'https://api.test/v1/webhooks/paynow',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    Object.assign(config.payments.paynow, originalPaynow);
  });

  test('signs values in the supplied order, upper-cased', () => {
    const values = ['Paid', 'PAY-1', '12345', '200.00', 'https://paynow.example/poll'];
    expect(paynowProvider.signValues(values, integrationKey)).toBe(sign(values));
    expect(paynowProvider.signValues(values, integrationKey)).toMatch(/^[0-9A-F]{128}$/);
  });

  test('parses form payloads without losing field order and URL-decodes values', () => {
    const pairs = paynowProvider.parseOrderedForm(
      'status=Paid&reference=PAY-1&pollurl=https%3A%2F%2Fexample.com%2Fpoll%3Fx%3D1&hash=ABC'
    );
    expect(pairs).toEqual([
      ['status', 'Paid'],
      ['reference', 'PAY-1'],
      ['pollurl', 'https://example.com/poll?x=1'],
      ['hash', 'ABC'],
    ]);
  });

  test('verifies a hash built from the parsed values', () => {
    const values = ['Paid', 'PAY-1', '12345', '200.00', 'https://example.com/poll'];
    const hash = sign(values);
    const raw = `status=Paid&reference=PAY-1&paynowreference=12345&amount=200.00&pollurl=${encodeURIComponent(
      'https://example.com/poll'
    )}&hash=${hash}`;

    expect(paynowProvider.verifyHash(raw, integrationKey)).toBe(true);
    expect(paynowProvider.verifyHash(raw.replace('Paid', 'Failed'), integrationKey)).toBe(false);
  });

  test('maps Paynow statuses to payment statuses', () => {
    expect(paynowProvider.mapStatus('Paid')).toBe('succeeded');
    expect(paynowProvider.mapStatus('Awaiting Delivery')).toBe('succeeded');
    expect(paynowProvider.mapStatus('Cancelled')).toBe('cancelled');
    expect(paynowProvider.mapStatus('Failed')).toBe('failed');
    expect(paynowProvider.mapStatus('Refunded')).toBe('refunded');
    expect(paynowProvider.mapStatus('Pending')).toBe('processing');
    expect(paynowProvider.mapStatus('Created')).toBe('processing');
    expect(paynowProvider.mapStatus('Sent')).toBe('processing');
  });

  test('converts between major and minor units without floating point loss', () => {
    expect(paynowProvider.amountToMajor(20000)).toBe('200.00');
    expect(paynowProvider.amountToMajor(1)).toBe('0.01');
    expect(paynowProvider.majorToMinor('200.00')).toBe(20000);
    expect(paynowProvider.majorToMinor('0.01')).toBe(1);
    expect(paynowProvider.majorToMinor('not-a-number')).toBeNull();
  });

  test('returns a parsed, verified webhook payload', () => {
    const values = ['Paid', 'PAY-1', '12345', '200.00', 'https://example.com/poll'];
    const hash = sign(values);
    const raw = Buffer.from(
      `status=Paid&reference=PAY-1&paynowreference=12345&amount=200.00&pollurl=${encodeURIComponent(
        'https://example.com/poll'
      )}&hash=${hash}`
    );

    expect(paynowProvider.parseWebhook(raw)).toMatchObject({
      eventId: hash,
      status: 'succeeded',
      amountMinor: 20000,
      reference: 'PAY-1',
      providerPaymentId: '12345',
    });
  });

  test('rejects a webhook with an invalid hash', () => {
    const raw = Buffer.from('status=Paid&reference=PAY-1&amount=200.00&hash=DEADBEEF');
    expect(() => paynowProvider.parseWebhook(raw)).toThrow('Invalid Paynow webhook hash');
  });
});

describe('paynow.provider network calls', () => {
  const payment = {
    _id: 'payment-1',
    reference: 'PAY-1',
    amountMinor: 20000,
    currency: 'USD',
    booking: 'booking-1',
  };

  beforeEach(() => {
    Object.assign(config.payments.paynow, originalPaynow, {
      integrationId: '12345',
      integrationKey,
      baseUrl: 'https://paynow.test/interface',
      returnUrl: 'https://app.test/return',
      resultUrl: 'https://api.test/v1/webhooks/paynow',
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    Object.assign(config.payments.paynow, originalPaynow);
  });

  test('initiates a web checkout and verifies the response hash', async () => {
    const rawResponse = signedForm([
      ['status', 'Ok'],
      ['browserurl', 'https://paynow.test/browser'],
      ['pollurl', 'https://paynow.test/poll'],
      ['paynowreference', '999'],
    ]);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => rawResponse });

    const result = await paynowProvider.createPayment({
      payment,
      user: { email: 'traveller@example.com' },
      method: 'paynow',
    });

    expect(result).toMatchObject({
      providerPaymentId: '999',
      providerReference: 'PAY-1',
      status: 'requires_action',
      pollUrl: 'https://paynow.test/poll',
      redirectUrl: 'https://paynow.test/browser',
    });
    const request = global.fetch.mock.calls[0];
    expect(request[0]).toBe('https://paynow.test/interface/initiatetransaction');
    const body = new URLSearchParams(request[1].body);
    expect(body.get('id')).toBe('12345');
    expect(body.get('amount')).toBe('200.00');
    expect(body.get('method')).toBeNull();
    expect(body.get('phone')).toBeNull();
    expect(body.get('hash')).toMatch(/^[0-9A-F]{128}$/);
  });

  test('initiates an EcoCash express checkout through the remote endpoint', async () => {
    const rawResponse = signedForm([
      ['status', 'Ok'],
      ['instructions', 'Dial *151*2*2# and enter your PIN'],
      ['pollurl', 'https://paynow.test/poll'],
    ]);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => rawResponse });

    const result = await paynowProvider.createPayment({
      payment,
      user: { email: 'traveller@example.com' },
      method: 'ecocash',
      phone: '0771111111',
    });

    expect(result).toMatchObject({
      status: 'requires_action',
      pollUrl: 'https://paynow.test/poll',
      redirectUrl: null,
      instructions: 'Dial *151*2*2# and enter your PIN',
    });
    const request = global.fetch.mock.calls[0];
    expect(request[0]).toBe('https://paynow.test/interface/remotetransaction');
    const body = new URLSearchParams(request[1].body);
    expect(body.get('method')).toBe('ecocash');
    expect(body.get('phone')).toBe('0771111111');
  });

  test('returns InnBucks authorization fields from express checkout', async () => {
    const rawResponse = signedForm([
      ['status', 'Ok'],
      ['authorizationcode', 'ABC123'],
      ['authorizationexpires', '31-Dec-2026 23:59'],
      ['pollurl', 'https://paynow.test/poll'],
    ]);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => rawResponse });

    const result = await paynowProvider.createPayment({
      payment,
      user: { email: 'traveller@example.com' },
      method: 'innbucks',
      phone: '0771111111',
    });

    expect(result).toMatchObject({
      authorizationCode: 'ABC123',
      authorizationExpires: '31-Dec-2026 23:59',
    });
    expect(result.instructions).toContain('ABC123');
    expect(global.fetch.mock.calls[0][0]).toBe('https://paynow.test/interface/remotetransaction');
  });

  test('rejects a Paynow response with an invalid hash', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => 'status=Ok&hash=DEADBEEF' });

    await expect(paynowProvider.createPayment({ payment, user: { email: 'a@b.com' } })).rejects.toThrow(
      'Paynow response hash could not be verified'
    );
  });

  test('surfaces an unhashed Paynow validation error', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => 'status=Error&error=The+following+fields+are+missing%3A+reference%2C+amount',
    });

    await expect(paynowProvider.createPayment({ payment, user: { email: 'a@b.com' } })).rejects.toThrow(
      'The following fields are missing: reference, amount'
    );
  });

  test('polls a transaction and maps the provider status to succeeded', async () => {
    const rawResponse = signedForm([
      ['status', 'Paid'],
      ['paynowreference', '999'],
      ['amount', '200.00'],
    ]);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, text: async () => rawResponse });

    const result = await paynowProvider.retrievePayment({
      ...payment,
      pollUrl: 'https://paynow.test/poll',
      providerPaymentId: '999',
    });

    expect(result).toMatchObject({ status: 'succeeded', amountMinor: 20000, providerPaymentId: '999' });
    expect(global.fetch.mock.calls[0][1].method).toBe('POST');
  });

  test('surfaces HTTP failures from Paynow', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 502, text: async () => '' });

    await expect(paynowProvider.retrievePayment({ ...payment, pollUrl: 'https://paynow.test/poll' })).rejects.toThrow(
      'Paynow returned HTTP 502'
    );
  });

  test('rejects automated refunds and payouts unsupported by Paynow', async () => {
    await expect(paynowProvider.refundPayment()).rejects.toThrow('Paynow does not expose an automated refund API');
    await expect(paynowProvider.createTransfer()).rejects.toThrow('Paynow does not expose an automated payout API');
  });

  test('refuses to initiate without credentials', async () => {
    config.payments.paynow.integrationId = undefined;
    await expect(paynowProvider.createPayment({ payment })).rejects.toThrow('Paynow is not configured');
  });
});
