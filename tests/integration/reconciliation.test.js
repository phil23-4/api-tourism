const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, Booking, Payment, Payout, ReconciliationException, Refund, Tour, User } = require('../../src/models');
const ledgerService = require('../../src/services/ledger.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const now = new Date();
const periodStart = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
const periodEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);

const createFinanceFixture = async () => {
  const tour = await Tour.create({
    name: `Reconciliation tour ${Date.now()}`,
    duration: 2,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used for reconciliation tests.',
    startDates: [new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)],
    currency: 'USD',
  });
  const booking = await Booking.create({
    user: userOne._id,
    tour: tour._id,
    departureDate: tour.startDates[0],
    partySize: 1,
    unitPriceMinor: 10000,
    totalPriceMinor: 10000,
    currency: 'USD',
    cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 50 },
  });
  const adminUser = await User.findById(admin._id);
  const payment = await Payment.create({
    reference: 'PAY-RECON-1',
    booking: booking._id,
    user: userOne._id,
    provider: 'stripe',
    currency: 'USD',
    amountMinor: 10000,
    receivedAmountMinor: 10000,
    status: 'succeeded',
    active: false,
    providerPaymentId: 'pi_recon_ok',
    paidAt: now,
  });
  await ledgerService.recordCharge(payment, adminUser);
  const shortPayment = await Payment.create({
    reference: 'PAY-RECON-2',
    booking: booking._id,
    user: userOne._id,
    provider: 'stripe',
    currency: 'USD',
    amountMinor: 5000,
    receivedAmountMinor: 5000,
    status: 'succeeded',
    active: false,
    providerPaymentId: 'pi_recon_short',
    paidAt: now,
  });
  await ledgerService.recordCharge(shortPayment, adminUser);
  const missingLedgerPayment = await Payment.create({
    reference: 'PAY-RECON-3',
    booking: booking._id,
    user: userOne._id,
    provider: 'stripe',
    currency: 'USD',
    amountMinor: 2000,
    receivedAmountMinor: 2000,
    status: 'succeeded',
    active: false,
    providerPaymentId: 'pi_recon_missing_ledger',
    paidAt: now,
  });
  const refund = await Refund.create({
    reference: 'REF-RECON-1',
    payment: payment._id,
    booking: booking._id,
    user: userOne._id,
    provider: 'stripe',
    currency: 'USD',
    amountMinor: 1000,
    status: 'succeeded',
    providerRefundId: 're_recon_ok',
    trigger: 'operator',
    processedAt: now,
  });
  await ledgerService.recordRefund(refund, adminUser);
  const payout = await Payout.create({
    reference: 'POY-RECON-1',
    recipient: admin._id,
    booking: booking._id,
    amountMinor: 3000,
    currency: 'USD',
    provider: 'stripe_connect',
    providerTransferId: 'tr_recon_ok',
    status: 'paid',
    processedAt: now,
  });
  await ledgerService.recordPayout(payout, adminUser);
  return { payment, shortPayment, missingLedgerPayment, refund, payout };
};

const reportBody = (entries) => ({
  provider: 'stripe',
  periodStart: periodStart.toISOString(),
  periodEnd: periodEnd.toISOString(),
  source: 'test-settlement.csv',
  includeUnreportedLocal: false,
  entries,
});

const baseEntries = () => [
  {
    providerTransactionId: 'pi_recon_ok',
    type: 'payment',
    amountMinor: 10000,
    currency: 'USD',
    status: 'settled',
    occurredAt: now.toISOString(),
  },
  {
    providerTransactionId: 'pi_recon_short',
    type: 'payment',
    amountMinor: 6000,
    currency: 'USD',
    status: 'settled',
    occurredAt: now.toISOString(),
  },
  {
    providerTransactionId: 'pi_recon_missing_ledger',
    type: 'payment',
    amountMinor: 2000,
    currency: 'USD',
    status: 'settled',
    occurredAt: now.toISOString(),
  },
  {
    providerTransactionId: 'pi_not_local',
    type: 'payment',
    amountMinor: 7777,
    currency: 'USD',
    status: 'settled',
    occurredAt: now.toISOString(),
  },
  {
    providerTransactionId: 're_recon_ok',
    type: 'refund',
    amountMinor: 1000,
    currency: 'USD',
    status: 'settled',
    occurredAt: now.toISOString(),
  },
  {
    providerTransactionId: 'tr_recon_ok',
    type: 'payout',
    amountMinor: 3000,
    currency: 'USD',
    status: 'settled',
    occurredAt: now.toISOString(),
  },
];

describe('Settlement reconciliation', () => {
  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    await createFinanceFixture();
  });

  test('imports a settlement report, matches local records, and records exceptions', async () => {
    const imported = await request(app)
      .post('/v1/admin/reconciliation/imports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send(reportBody(baseEntries()))
      .expect(httpStatus.CREATED);
    expect(imported.body.report).toMatchObject({ provider: 'stripe', rowCount: 6, status: 'imported' });
    expect(imported.body.report.checksum).toMatch(/^[a-f0-9]{64}$/);

    const duplicate = await request(app)
      .post('/v1/admin/reconciliation/imports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send(reportBody(baseEntries()))
      .expect(httpStatus.CONFLICT);
    expect(duplicate.body.errorCode).toBe('SETTLEMENT_REPORT_DUPLICATE');

    const run = await request(app)
      .post('/v1/admin/reconciliation/runs')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reportId: imported.body.report.id, includeUnreportedLocal: false })
      .expect(httpStatus.CREATED);
    expect(run.body.run).toMatchObject({
      status: 'completed',
      rowCount: 6,
      matchedCount: 3,
      exceptionCount: 3,
    });
    expect(run.body.run.totals[0]).toMatchObject({
      currency: 'USD',
      providerMinor: 29777,
      localMinor: 21000,
      differenceMinor: 8777,
    });

    const exceptions = await request(app)
      .get('/v1/admin/reconciliation/exceptions')
      .query({ run: run.body.run.id, status: 'open' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(exceptions.body.exceptions.totalResults).toBe(3);
    const codes = exceptions.body.exceptions.results.map((entry) => entry.code).sort();
    expect(codes).toEqual(['amount_mismatch', 'missing_ledger_entry', 'missing_local_record']);

    const resolved = await request(app)
      .post(`/v1/admin/reconciliation/exceptions/${exceptions.body.exceptions.results[0].id}/resolve`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ resolution: 'Provider confirmed the missing transfer' })
      .expect(httpStatus.OK);
    expect(resolved.body.exception).toMatchObject({ status: 'resolved' });
    expect(await AuditEvent.countDocuments({ action: 'reconciliation.exception_resolved' })).toBe(1);
    expect(await ReconciliationException.countDocuments({ status: 'open' })).toBe(2);
  });

  test('flags unreported local records and enforces reconciliation permissions', async () => {
    const imported = await request(app)
      .post('/v1/admin/reconciliation/imports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send(reportBody([baseEntries()[3]]))
      .expect(httpStatus.CREATED);
    const run = await request(app)
      .post('/v1/admin/reconciliation/runs')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reportId: imported.body.report.id, includeUnreportedLocal: true })
      .expect(httpStatus.CREATED);
    expect(run.body.run.exceptionCount).toBeGreaterThanOrEqual(4);
    expect(
      await ReconciliationException.countDocuments({
        run: run.body.run.id,
        code: 'unreported_local_record',
      })
    ).toBeGreaterThanOrEqual(3);

    await request(app)
      .get('/v1/admin/reconciliation/reports')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .post('/v1/admin/reconciliation/imports')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send(reportBody(baseEntries()))
      .expect(httpStatus.FORBIDDEN);
  });
});
