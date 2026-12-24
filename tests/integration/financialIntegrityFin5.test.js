const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const {
  Booking,
  GiftCard,
  GiftCardOrder,
  Invoice,
  JobHeartbeat,
  LedgerEntry,
  Notification,
  Payment,
  Payout,
  SettlementEntry,
  SettlementReport,
  Tour,
} = require('../../src/models');
const { userOne, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, adminAccessToken } = require('../fixtures/token.fixture');
const financialIntegrityService = require('../../src/services/financialIntegrity.service');
const giftCardService = require('../../src/services/giftCard.service');
const giftCardPurchaseService = require('../../src/services/giftCardPurchase.service');
const invoiceService = require('../../src/services/invoice.service');
const ledgerService = require('../../src/services/ledger.service');
const paymentService = require('../../src/services/payment.service');
const payoutService = require('../../src/services/payout.service');
const reconciliationService = require('../../src/services/reconciliation.service');
const { recordJobRun } = require('../../src/utils/jobHeartbeat');
const { mockProvider } = require('../../src/services/payments');

jest.setTimeout(30000);
setupTestDB();

const owner = { id: userOne._id.toString(), role: 'user' };
const adminActor = { id: admin._id.toString(), role: 'admin' };

let sequence = 0;
const next = () => {
  sequence += 1;
  return `${Date.now()}-${sequence}`;
};

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const createTour = () =>
  Tour.create({
    name: 'FIN-5 integrity tour',
    duration: 2,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used for financial integrity reporting.',
    startDates: [futureDate()],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
  });

const createBooking = async (body = {}) => {
  const tour = await createTour();
  const response = await request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .send({
      tour: tour._id.toHexString(),
      departureDate: tour.startDates[0].toISOString().slice(0, 10),
      partySize: 2,
      ...body,
    })
    .expect(httpStatus.CREATED);
  return { tour, bookingId: response.body.booking.id };
};

const createHealthyFinancialDataset = async () => {
  const issued = await giftCardService.issueGiftCard({
    payload: { amountMinor: 5000, currency: 'USD' },
    actor: adminActor,
    requestId: 'fin5:issue',
  });
  const { bookingId } = await createBooking({ giftCardCode: issued.code });
  const createdPayment = await paymentService.createPayment(
    owner,
    { booking: bookingId, provider: 'stripe' },
    'fin5:payment'
  );
  let payment = await Payment.findById(createdPayment.payment._id);
  payment = await paymentService.markPaymentSucceeded(
    payment,
    {
      amountMinor: payment.amountMinor,
      amountReceivedMinor: payment.amountMinor,
      currency: payment.currency,
      providerStatus: 'succeeded',
      providerPaymentId: payment.providerPaymentId,
      providerChargeId: `ch_fin5_${payment._id}`,
    },
    owner,
    'fin5:payment'
  );
  const invoice = await invoiceService.issueInvoice({
    bookingId,
    actor: adminActor,
    requestId: 'fin5:invoice',
  });
  await invoiceService.issueCreditNote({
    invoiceId: invoice._id,
    amountMinor: 1000,
    reason: 'FIN-5 goodwill credit',
    actor: adminActor,
    requestId: 'fin5:credit-note',
  });
  const settlement = await reconciliationService.importReport({
    payload: {
      provider: 'stripe',
      periodStart: new Date(Date.now() - 60 * 60 * 1000),
      periodEnd: new Date(Date.now() + 60 * 60 * 1000),
      entries: [
        {
          providerTransactionId: `pi_fin5_fee_${next()}`,
          type: 'payment',
          amountMinor: 15000,
          currency: 'USD',
          status: 'settled',
          occurredAt: new Date(),
          feeMinor: 100,
          reference: 'FIN-5 fee report',
        },
      ],
    },
    actor: adminActor,
    requestId: 'fin5:settlement',
  });
  const payout = await payoutService.createPayout(
    adminActor,
    { recipient: userOne._id.toString(), amountMinor: 5000, currency: 'USD', provider: 'manual' },
    'fin5:payout'
  );
  await payoutService.markPayoutPaid(adminActor, payout._id, { reference: 'FIN-5 paid' }, 'fin5:payout-paid');

  return {
    bookingId,
    giftCard: issued,
    payment: await Payment.findById(payment._id),
    invoice: await Invoice.findById(invoice._id),
    settlement,
    payout: await Payout.findById(payout._id),
  };
};

beforeEach(async () => {
  mockProvider.reset();
  await insertUsers([userOne, admin]);
});

describe('FIN-5 financial integrity report', () => {
  test('returns a clean report for a complete financial workflow and exposes it through the admin API', async () => {
    const healthy = await createHealthyFinancialDataset();
    const report = await financialIntegrityService.runFinancialIntegrityReport();
    expect(report).toMatchObject({
      version: 1,
      ok: true,
      summary: { checksRun: 6, failedChecks: 0, issueCount: 0 },
    });
    expect(report.checks).toMatchObject({
      paymentTotals: { ok: true, checked: 1, issueCount: 0 },
      bookingTotals: { ok: true, checked: 1, issueCount: 0 },
      giftCardIntegrity: { ok: true, checked: 1, issueCount: 0 },
      invoiceIntegrity: { ok: true, checked: 1, issueCount: 0 },
      ledgerKeys: { ok: true, issueCount: 0 },
      payoutAvailability: { ok: true, checked: 2 },
    });
    expect(report.checks.payoutAvailability.breakdown[0]).toMatchObject({
      currency: 'USD',
      providerFeesMinor: 100,
      postedProviderFeesMinor: 100,
      unpostedProviderFeesMinor: 0,
    });

    await paymentService.createRefund(
      adminActor,
      healthy.payment._id,
      { amountMinor: 1000, reason: 'FIN-5 clean refund path' },
      'fin5:clean-refund'
    );
    expect((await financialIntegrityService.runFinancialIntegrityReport()).ok).toBe(true);

    const res = await request(app)
      .get('/v1/admin/accounting/integrity')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(res.body.report).toMatchObject({ ok: true, summary: { checksRun: 6 } });
    await request(app)
      .get('/v1/admin/accounting/integrity')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });

  test('detects payment, booking, gift-card, invoice, ledger, and availability differences', async () => {
    const healthy = await createHealthyFinancialDataset();
    await Payment.updateOne({ _id: healthy.payment._id }, { $inc: { receivedAmountMinor: 1 } });
    await Booking.updateOne({ _id: healthy.bookingId }, { $inc: { amountDueMinor: 1 } });
    await GiftCard.updateOne({ _id: healthy.giftCard._id }, { $inc: { balanceMinor: 1 } });
    await Invoice.updateOne({ _id: healthy.invoice._id }, { $inc: { creditedMinor: 1 } });
    await LedgerEntry.deleteOne({ dedupeKey: `charge:${healthy.payment._id}` });

    const report = await financialIntegrityService.runFinancialIntegrityReport();
    expect(report.ok).toBe(false);
    expect(report.checks.paymentTotals).toMatchObject({ ok: false });
    expect(report.checks.paymentTotals.issues.map((issue) => issue.reason)).toContain('received_amount_mismatch');
    expect(report.checks.bookingTotals.issues.map((issue) => issue.reason)).toEqual(
      expect.arrayContaining(['paid_amount_mismatch', 'amount_due_mismatch'])
    );
    expect(report.checks.giftCardIntegrity).toMatchObject({ ok: false });
    expect(report.checks.invoiceIntegrity).toMatchObject({ ok: false });
    expect(report.checks.ledgerKeys).toMatchObject({ ok: false });
    expect(
      report.checks.ledgerKeys.issues.some(
        (issue) => issue.code === 'payment_charge_ledger' && issue.reason === 'missing_ledger_entry'
      )
    ).toBe(true);
    expect(report.checks.payoutAvailability).toMatchObject({ ok: false });
  });

  test('provider fees post once to the ledger and availability does not count them twice', async () => {
    await LedgerEntry.create({
      dedupeKey: `test:fin5:charge:${next()}`,
      type: 'charge',
      direction: 'in',
      account: 'platform_cash',
      amountMinor: 10000,
      currency: 'USD',
      description: 'FIN-5 fee posting test charge',
    });
    const report = await SettlementReport.create({
      reportKey: `fin5-fee-${next()}`,
      provider: 'stripe',
      periodStart: new Date(Date.now() - 60 * 60 * 1000),
      periodEnd: new Date(Date.now() + 60 * 60 * 1000),
      rowCount: 1,
      checksum: `fin5-fee-checksum-${next()}`,
    });
    await SettlementEntry.create({
      report: report._id,
      provider: 'stripe',
      providerTransactionId: `pi_fin5_fee_only_${next()}`,
      type: 'payment',
      amountMinor: 10000,
      currency: 'USD',
      status: 'settled',
      occurredAt: new Date(),
      feeMinor: 250,
    });

    const first = await ledgerService.postProviderFees();
    expect(first).toMatchObject({ checked: 1, created: 1, failed: 0 });
    expect(await ledgerService.getBalance('USD')).toBe(9750);
    const feeEntry = await LedgerEntry.findOne({ type: 'provider_fee', currency: 'USD' }).lean();
    expect(feeEntry).toMatchObject({ amountMinor: 250, direction: 'out', account: 'platform_cash' });
    const availability = await ledgerService.getPayoutAvailability('USD');
    expect(availability).toMatchObject({
      ledgerNetMinor: 9750,
      providerFeesMinor: 250,
      postedProviderFeesMinor: 250,
      unpostedProviderFeesMinor: 0,
      availableMinor: 9750,
    });

    const second = await ledgerService.postProviderFees();
    expect(second).toMatchObject({ checked: 1, created: 0, existing: 1, failed: 0 });
    expect(await LedgerEntry.countDocuments({ type: 'provider_fee' })).toBe(1);
  });
});

describe('FIN-5 ledger-key-driven reconciliation', () => {
  test('repairs a succeeded payment older than 24 hours from its missing charge ledger key', async () => {
    const healthy = await createHealthyFinancialDataset();
    await LedgerEntry.deleteOne({ dedupeKey: `charge:${healthy.payment._id}` });
    await Payment.collection.updateOne(
      { _id: healthy.payment._id },
      { $set: { paidAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) } }
    );

    const stats = await paymentService.reconcilePayments();
    expect(stats).toMatchObject({ errors: 0, failed: 0 });
    expect(stats.repaired).toBeGreaterThanOrEqual(1);
    const charge = await LedgerEntry.findOne({ dedupeKey: `charge:${healthy.payment._id}` }).lean();
    expect(charge).toMatchObject({ amountMinor: 15000, currency: 'USD', type: 'charge' });
    expect((await financialIntegrityService.runFinancialIntegrityReport()).checks.ledgerKeys.ok).toBe(true);
  });

  test('repairs a succeeded refund with a missing refund ledger key', async () => {
    const healthy = await createHealthyFinancialDataset();
    const refund = await paymentService.createRefund(
      adminActor,
      healthy.payment._id,
      { amountMinor: 1000, reason: 'FIN-5 interrupted refund' },
      'fin5:refund'
    );
    await LedgerEntry.deleteOne({ dedupeKey: `refund:${refund._id}` });
    expect(await LedgerEntry.exists({ dedupeKey: `refund:${refund._id}` })).toBeNull();

    const stats = await paymentService.reconcilePayments();
    expect(stats).toMatchObject({ errors: 0, failed: 0 });
    expect(stats.repaired).toBeGreaterThanOrEqual(1);
    const entry = await LedgerEntry.findOne({ dedupeKey: `refund:${refund._id}` }).lean();
    expect(entry).toMatchObject({ amountMinor: 1000, type: 'refund', currency: 'USD' });
  });

  test('gift-card reconciliation restores a missing delivery side effect and missing ledger keys', async () => {
    const created = await request(app)
      .post('/v1/gift-cards/orders')
      .send({
        productId: 'usd-25',
        provider: 'stripe',
        purchaserName: 'Gift Buyer',
        purchaserEmail: 'buyer@example.com',
        recipientName: 'Gift Recipient',
        recipientEmail: 'recipient@example.com',
      })
      .expect(httpStatus.CREATED);
    const order = await GiftCardOrder.findById(created.body.order.id);
    const fulfilled = await giftCardPurchaseService.markOrderPaidFromProvider({
      order,
      details: { amountMinor: order.amountMinor, currency: order.currency },
      actor: null,
      requestId: 'fin5:gift-order',
    });
    const giftCard = await GiftCard.findById(fulfilled.giftCard);
    const deliveryKey = `gift_card_order:${order._id}:recipient`;
    expect(await Notification.exists({ dedupeKey: deliveryKey })).toBeTruthy();

    await Notification.deleteOne({ dedupeKey: deliveryKey });
    await LedgerEntry.deleteMany({
      dedupeKey: { $in: [`gift_card_purchase:${order._id}`, `gift_card_issue:${giftCard._id}`] },
    });

    const stats = await giftCardPurchaseService.reconcilePendingOrders({ olderThanMinutes: 0 });
    expect(stats).toMatchObject({ errors: 0, failed: 0 });
    expect(stats.deliveriesRepaired).toBe(1);
    expect(stats.ledgerRepairs).toBe(2);
    expect(await Notification.exists({ dedupeKey: deliveryKey })).toBeTruthy();
    expect(await LedgerEntry.exists({ dedupeKey: `gift_card_purchase:${order._id}` })).toBeTruthy();
    expect(await LedgerEntry.exists({ dedupeKey: `gift_card_issue:${giftCard._id}` })).toBeTruthy();
    expect((await financialIntegrityService.runFinancialIntegrityReport()).ok).toBe(true);

    await GiftCardOrder.updateOne({ _id: order._id }, { $set: { status: 'paid', fulfilledAt: null } });
    await Notification.deleteOne({ dedupeKey: deliveryKey });
    const paidWithCard = await giftCardPurchaseService.reconcilePendingOrders({ olderThanMinutes: 0 });
    expect(paidWithCard.deliveriesRepaired).toBe(1);
    expect((await GiftCardOrder.findById(order._id)).status).toBe('fulfilled');
    expect(await Notification.exists({ dedupeKey: deliveryKey })).toBeTruthy();
  });

  test('financial job heartbeats expose item counts and failed items do not become success', async () => {
    await recordJobRun('reconcile-payments', {
      checked: 4,
      succeeded: 3,
      failed: 1,
      stale: 2,
      summary: { errors: 1 },
    });
    const failed = await request(app)
      .get('/v1/admin/jobs/reconcile-payments')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(failed.body.job).toMatchObject({
      status: 'degraded',
      lastRunStatus: 'failed',
      itemsChecked: 4,
      itemsSucceeded: 3,
      itemsFailed: 1,
      staleWorkCount: 2,
    });
    expect(failed.body.job.lastSuccessAt).toBeNull();
    expect(failed.body.job.lastError).toContain('1 item(s) failed');

    await recordJobRun('reconcile-payments', {
      checked: 4,
      succeeded: 4,
      failed: 0,
      stale: 1,
      summary: { errors: 0 },
    });
    const clean = await request(app)
      .get('/v1/admin/jobs/reconcile-payments')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(clean.body.job).toMatchObject({
      status: 'healthy',
      lastRunStatus: 'succeeded_with_stale',
      itemsChecked: 4,
      itemsSucceeded: 4,
      itemsFailed: 0,
      staleWorkCount: 1,
    });
    expect(clean.body.job.lastSuccessAt).not.toBeNull();
  });

  test('a mismatched ledger key is reported and makes reconciliation fail instead of reporting a clean success', async () => {
    const healthy = await createHealthyFinancialDataset();
    const charge = await LedgerEntry.findOne({ dedupeKey: `charge:${healthy.payment._id}` });
    await LedgerEntry.updateOne({ _id: charge._id }, { $inc: { amountMinor: 25 } });

    const report = await financialIntegrityService.runFinancialIntegrityReport();
    expect(report.checks.ledgerKeys.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'payment_charge_ledger', reason: 'ledger_amount_mismatch' })])
    );
    const stats = await paymentService.reconcilePayments();
    expect(stats.failed).toBeGreaterThanOrEqual(1);
    expect(stats.errors).toBeGreaterThanOrEqual(1);
    // The job wrapper treats failed items as a failed run, not a clean success.
    await recordJobRun('reconcile-payments', {
      checked: stats.checked,
      succeeded: stats.succeeded,
      failed: stats.failed,
      stale: stats.stale,
    });
    expect((await JobHeartbeat.findOne({ name: 'reconcile-payments' })).lastRunStatus).toBe('failed');
  });
});
