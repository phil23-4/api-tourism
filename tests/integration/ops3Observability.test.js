const request = require('supertest');
const mongoose = require('mongoose');
const httpStatus = require('http-status');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { Notification, Payment, ReconciliationException, Refund, WebhookEvent } = require('../../src/models');
const { refreshOperationalMetrics, register, setDatabaseReady } = require('../../src/observability/metrics');

setupTestDB();

const originalMetrics = { ...config.metrics };
const metricsToken = 'ops3-metrics-token-32-characters';

afterEach(() => {
  config.metrics.enabled = originalMetrics.enabled;
  config.metrics.token = originalMetrics.token;
});

describe('OPS-3 scrape-time readiness and operational gauges', () => {
  test('a metrics scrape measures MongoDB readiness instead of relying on a prior /ready call', async () => {
    config.metrics.enabled = true;
    config.metrics.token = metricsToken;
    setDatabaseReady(false);

    const response = await request(app).get('/metrics').set('Authorization', `Bearer ${metricsToken}`).expect(httpStatus.OK);

    expect(response.text).toMatch(/zim_tourism_database_ready 1/);
  });

  test('exposes payment/refund unknown states, reconciliation exceptions, webhook failures, and email failures', async () => {
    const objectId = () => new mongoose.Types.ObjectId();
    await Payment.create({
      reference: 'OPS3-PAYMENT-1',
      booking: objectId(),
      user: objectId(),
      provider: 'stripe',
      currency: 'USD',
      amountMinor: 1000,
      status: 'requires_reconciliation',
    });
    await Refund.create({
      reference: 'OPS3-REFUND-1',
      payment: objectId(),
      booking: objectId(),
      user: objectId(),
      provider: 'stripe',
      currency: 'USD',
      amountMinor: 500,
      status: 'requires_reconciliation',
    });
    await ReconciliationException.create({
      run: objectId(),
      report: objectId(),
      provider: 'stripe',
      type: 'payment',
      code: 'missing_ledger_entry',
      description: 'OPS-3 test exception',
    });
    await Notification.create({
      type: 'system.generic',
      channel: 'email',
      recipient: 'ops3@example.test',
      template: 'system.generic',
      dedupeKey: 'ops3:email:failed',
      status: 'failed',
    });
    await WebhookEvent.create({
      provider: 'stripe',
      eventId: 'evt_ops3_failed',
      status: 'failed',
    });

    await refreshOperationalMetrics();
    const text = await register.metrics();

    expect(text).toMatch(/zim_tourism_payment_unknown_states\{kind="payment"\} 1/);
    expect(text).toMatch(/zim_tourism_payment_unknown_states\{kind="refund"\} 1/);
    expect(text).toMatch(/zim_tourism_reconciliation_exceptions\{status="open"\} 1/);
    expect(text).toMatch(/zim_tourism_webhook_failed_events\{provider="stripe"\} 1/);
    expect(text).toMatch(/zim_tourism_notification_outbox_failed_items\{channel="email"\} 1/);
  });

  test('rejects a JSON request body above the configured HTTP_BODY_LIMIT', async () => {
    const response = await request(app)
      .post('/v1/auth/login')
      .send({ email: 'a'.repeat(1024 * 1024 + 100), password: 'irrelevant' });

    expect(response.status).toBe(httpStatus.REQUEST_ENTITY_TOO_LARGE);
  });
});
