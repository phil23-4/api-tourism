const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { AuditEvent, CreditNote, ExportJob, Invoice, Payment, Tour, User } = require('../../src/models');
const exportService = require('../../src/services/export.service');
const paymentService = require('../../src/services/payment.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const dateInput = (date) => date.toISOString().slice(0, 10);

const createTour = () =>
  Tour.create({
    name: `Invoice tour ${Date.now()}`,
    duration: 2,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used for invoice and accounting tests.',
    startDates: [futureDate()],
    currency: 'USD',
  });

const createBooking = (tour) =>
  request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .send({ tour: tour._id.toHexString(), departureDate: dateInput(tour.startDates[0]), partySize: 2 });

const issueInvoice = (bookingId) =>
  request(app).post('/v1/admin/invoices').set('Authorization', `Bearer ${adminAccessToken}`).send({ bookingId });

const settle = async (paymentId) => {
  const payment = await Payment.findById(paymentId);
  const adminUser = await User.findById(admin._id);
  return paymentService.markPaymentSucceeded(
    payment,
    { amountMinor: payment.amountMinor, amountReceivedMinor: payment.amountMinor },
    adminUser,
    'test:invoices'
  );
};

describe('Invoices, credit notes, and accounting exports', () => {
  let tour;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    tour = await createTour();
  });

  test('issues an invoice, refreshes it on payment, and records a credit note', async () => {
    const booking = await createBooking(tour).expect(httpStatus.CREATED);
    const issued = await issueInvoice(booking.body.booking.id).expect(httpStatus.CREATED);
    expect(issued.body.invoice).toMatchObject({
      status: 'issued',
      currency: 'USD',
      subtotalMinor: 20000,
      totalMinor: 20000,
      amountPaidMinor: 0,
      balanceMinor: 20000,
    });
    expect(issued.body.invoice.invoiceNumber).toMatch(/^INV-/);

    const duplicate = await issueInvoice(booking.body.booking.id).expect(httpStatus.CONFLICT);
    expect(duplicate.body.errorCode).toBe('INVOICE_ALREADY_EXISTS');

    const payment = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ booking: booking.body.booking.id, provider: 'stripe' })
      .expect(httpStatus.CREATED);
    await settle(payment.body.payment.id);

    const paidInvoice = await Invoice.findById(issued.body.invoice.id);
    expect(paidInvoice).toMatchObject({
      status: 'paid',
      amountPaidMinor: 20000,
      balanceMinor: 0,
    });
    expect(paidInvoice.paidAt).toBeTruthy();

    const credit = await request(app)
      .post(`/v1/admin/invoices/${issued.body.invoice.id}/credit-notes`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ amountMinor: 1000, reason: 'Service adjustment' })
      .expect(httpStatus.CREATED);
    expect(credit.body.creditNote).toMatchObject({
      amountMinor: 1000,
      reason: 'Service adjustment',
      status: 'issued',
    });
    expect(credit.body.invoice.creditedMinor).toBe(1000);
    expect(credit.body.invoice.balanceMinor).toBe(0);
    expect(await CreditNote.countDocuments({ invoice: issued.body.invoice.id })).toBe(1);
    expect(await AuditEvent.countDocuments({ action: 'credit_note.issued' })).toBe(1);

    const tooLarge = await request(app)
      .post(`/v1/admin/invoices/${issued.body.invoice.id}/credit-notes`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ amountMinor: 20000, reason: 'Too much' })
      .expect(httpStatus.CONFLICT);
    expect(tooLarge.body.errorCode).toBe('CREDIT_NOTE_EXCEEDS_INVOICE');
  });

  test('voids an unpaid invoice and can issue a replacement', async () => {
    const booking = await createBooking(tour).expect(httpStatus.CREATED);
    const issued = await issueInvoice(booking.body.booking.id).expect(httpStatus.CREATED);
    const voided = await request(app)
      .post(`/v1/admin/invoices/${issued.body.invoice.id}/void`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ reason: 'Issued in error' })
      .expect(httpStatus.OK);
    expect(voided.body.invoice).toMatchObject({ status: 'void' });
    expect(voided.body.invoice.voidedAt).toBeTruthy();

    const replacement = await issueInvoice(booking.body.booking.id).expect(httpStatus.CREATED);
    expect(replacement.body.invoice.id).not.toBe(issued.body.invoice.id);
    expect(await Invoice.countDocuments({ booking: booking.body.booking.id })).toBe(2);
  });

  test('discovers and processes accounting ledger exports through the dedicated API', async () => {
    const booking = await createBooking(tour).expect(httpStatus.CREATED);
    const payment = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ booking: booking.body.booking.id, provider: 'stripe' })
      .expect(httpStatus.CREATED);
    await settle(payment.body.payment.id);

    const exporters = await request(app)
      .get('/v1/admin/accounting/exporters')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(exporters.body.exporters.map((entry) => entry.kind).sort()).toEqual([
      'accounting.credit-notes',
      'accounting.invoices',
      'accounting.ledger',
    ]);

    const created = await request(app)
      .post('/v1/admin/accounting/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ kind: 'accounting.ledger', format: 'csv', filters: { currency: 'USD' } })
      .expect(httpStatus.ACCEPTED);
    const outcome = await exportService.processQueued();
    expect(outcome).toMatchObject({ started: 1, completed: 1, failed: 0 });
    const job = await ExportJob.findById(created.body.exportJob.id);
    expect(job).toMatchObject({ status: 'completed', kind: 'accounting.ledger' });
    expect(job.rowCount).toBeGreaterThanOrEqual(1);

    const download = await request(app)
      .get(`/v1/admin/accounting/exports/${job._id}/download`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(download.headers['content-type']).toContain('text/csv');
    expect(download.text).toContain('type,direction,account,amountMinor');
    expect(download.text).toContain('charge');

    await request(app)
      .get('/v1/admin/accounting/exporters')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .post('/v1/admin/accounting/exports')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ kind: 'audit.events' })
      .expect(httpStatus.BAD_REQUEST);
  });

  test('requires invoice permissions', async () => {
    const booking = await createBooking(tour).expect(httpStatus.CREATED);
    await request(app)
      .post('/v1/admin/invoices')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ bookingId: booking.body.booking.id })
      .expect(httpStatus.FORBIDDEN);
    await request(app)
      .get('/v1/admin/invoices')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });
});
