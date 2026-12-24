const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, CreditNote, Invoice, Payment, Refund, Tour } = require('../../src/models');
const { userOne, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken, adminAccessToken } = require('../fixtures/token.fixture');
const { deferred } = require('../utils/interleaving');
const paymentService = require('../../src/services/payment.service');
const invoiceService = require('../../src/services/invoice.service');
const { mockProvider } = require('../../src/services/payments');

jest.setTimeout(30000);
setupTestDB();

const owner = { id: userOne._id.toString(), role: 'user' };
const adminActor = { id: admin._id.toString(), role: 'admin' };

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const createTour = () =>
  Tour.create({
    name: 'Refund invariants tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used for refund and credit-note invariant tests.',
    startDates: [futureDate()],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
  });

const createBooking = async () => {
  await insertUsers([userOne, admin]);
  const tour = await createTour();
  const response = await request(app)
    .post('/v1/bookings')
    .set('Authorization', `Bearer ${userOneAccessToken}`)
    .send({
      tour: tour._id.toHexString(),
      departureDate: tour.startDates[0].toISOString().slice(0, 10),
      partySize: 2,
    })
    .expect(201);
  return { tour, bookingId: response.body.booking.id };
};

const issueInvoice = async (bookingId) =>
  invoiceService.issueInvoice({ bookingId, actor: adminActor, requestId: 'refund-test:invoice' });

const createSucceededPayment = async ({ bookingId, provider = 'paynow', method = 'paynow' }) => {
  const result = await paymentService.createPayment(owner, { booking: bookingId, provider, method }, 'refund-test:payment');
  const payment = await Payment.findById(result.payment._id);
  await paymentService.markPaymentSucceeded(
    payment,
    {
      amountMinor: payment.amountMinor,
      amountReceivedMinor: payment.amountMinor,
      currency: payment.currency,
      providerStatus: 'succeeded',
      providerPaymentId: payment.providerPaymentId,
      providerChargeId: `ch_refund_test_${payment._id}`,
    },
    owner,
    'refund-test:payment'
  );
  return Payment.findById(payment._id);
};

const insertSucceededPayments = async (bookingId, amounts) => {
  const booking = await Booking.findById(bookingId);
  const payments = await Promise.all(
    amounts.map((amountMinor) => {
      const id = new mongoose.Types.ObjectId();
      return Payment.create({
        _id: id,
        reference: `PAY-TEST-${id.toHexString().toUpperCase()}`,
        booking: booking._id,
        user: booking.user,
        provider: 'paynow',
        method: 'paynow',
        currency: booking.currency,
        amountMinor,
        receivedAmountMinor: amountMinor,
        capturedAmountMinor: amountMinor,
        status: 'succeeded',
        active: false,
        paidAt: new Date(),
      });
    })
  );
  const paidMinor = amounts.reduce((sum, amount) => sum + amount, 0);
  await Booking.updateOne(
    { _id: booking._id },
    {
      $set: {
        paymentStatus: 'paid',
        paidAmountMinor: paidMinor,
        fullyPaidAt: new Date(),
        confirmedAt: new Date(),
        status: 'confirmed',
      },
    }
  );
  return payments;
};

const settle = (promise) =>
  promise.then(
    (value) => ({ status: 'fulfilled', value }),
    (reason) => ({ status: 'rejected', reason })
  );

const pauseUpdates = (Model, matches, participants = 2) => {
  const gate = deferred();
  const original = Model.findOneAndUpdate;
  let waiting = 0;
  let released = false;

  const spy = jest.spyOn(Model, 'findOneAndUpdate').mockImplementation(function pauseUpdate(filter, update, options) {
    if (!released && matches(update)) {
      waiting += 1;
      if (waiting === participants) {
        released = true;
        gate.resolve();
      }
      if (waiting <= participants) {
        return gate.promise.then(() => original.call(this, filter, update, options));
      }
    }
    return original.call(this, filter, update, options);
  });

  return { spy, waitingCount: () => waiting };
};

beforeEach(() => {
  mockProvider.reset();
});

describe('refund and credit invariants', () => {
  test('concurrent refund requests cannot reserve more than the payment received', async () => {
    const { bookingId } = await createBooking();
    const [payment] = await insertSucceededPayments(bookingId, [20000]);
    const updates = pauseUpdates(Payment, (update) => Boolean(update.$inc && update.$inc.reservedRefundMinor > 0));

    const results = await Promise.all([
      settle(paymentService.createRefund(adminActor, payment._id, { amountMinor: 15000, reason: 'first' }, 'test:1')),
      settle(paymentService.createRefund(adminActor, payment._id, { amountMinor: 15000, reason: 'second' }, 'test:2')),
    ]);
    updates.spy.mockRestore();

    expect(updates.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.errorCode).toBe('REFUND_EXCEEDS_PAYMENT');

    const savedPayment = await Payment.findById(payment._id).lean();
    const savedBooking = await Booking.findById(bookingId).lean();
    expect(savedPayment).toMatchObject({
      reservedRefundMinor: 15000,
      refundedAmountMinor: 0,
    });
    expect(savedBooking.refundAllocatedMinor).toBe(15000);
    expect(savedBooking.refundStatus).toBe('pending');
    expect(await Refund.countDocuments({ payment: payment._id })).toBe(1);
  });

  test('pending refunds reduce available funds and completion refreshes booking and invoice', async () => {
    const { bookingId } = await createBooking();
    const invoice = await issueInvoice(bookingId);
    const payment = await createSucceededPayment({ bookingId });

    const pending = await paymentService.createRefund(
      adminActor,
      payment._id,
      { amountMinor: 5000, reason: 'Partial refund' },
      'test:pending'
    );
    expect(pending).toMatchObject({ status: 'pending', manual: true });

    const storedPayment = await Payment.findById(payment._id).lean();
    expect(storedPayment.reservedRefundMinor).toBe(5000);

    const tooMuch = await settle(
      paymentService.createRefund(adminActor, payment._id, { amountMinor: 16000, reason: 'Too much' }, 'test:too-much')
    );
    expect(tooMuch.status).toBe('rejected');
    expect(tooMuch.reason.errorCode).toBe('REFUND_EXCEEDS_PAYMENT');

    const pendingInvoice = await Invoice.findById(invoice._id).lean();
    expect(pendingInvoice).toMatchObject({ amountPaidMinor: 20000, creditedMinor: 0, status: 'paid' });

    const completed = await paymentService.markRefundCompleted(adminActor, pending._id, 'test:complete', 'BANK-REF-0001');
    expect(completed).toMatchObject({
      status: 'succeeded',
      evidenceReference: 'BANK-REF-0001',
    });

    const savedPayment = await Payment.findById(payment._id).lean();
    const savedBooking = await Booking.findById(bookingId).lean();
    const refreshedInvoice = await Invoice.findById(invoice._id).lean();
    const creditNote = await CreditNote.findOne({ refund: pending._id }).lean();

    expect(savedPayment).toMatchObject({
      status: 'partially_refunded',
      refundedAmountMinor: 5000,
      reservedRefundMinor: 0,
    });
    expect(savedBooking).toMatchObject({
      paymentStatus: 'partially_refunded',
      refundStatus: 'refunded',
      refundAllocatedMinor: 5000,
    });
    expect(refreshedInvoice).toMatchObject({
      amountPaidMinor: 15000,
      creditedMinor: 5000,
      balanceMinor: 0,
      status: 'partially_credited',
    });
    expect(creditNote).toMatchObject({
      invoice: invoice._id,
      refund: pending._id,
      source: 'refund',
      amountMinor: 5000,
    });
  });

  test('one cancellation-policy cap is shared across every payment, including pending refunds', async () => {
    const { bookingId } = await createBooking();
    const payments = await insertSucceededPayments(bookingId, [10000, 10000]);
    await Booking.updateOne(
      { _id: bookingId },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancellationReason: 'Policy test',
          paymentStatus: 'paid',
          refundStatus: 'pending',
          refundAmountMinor: 10000,
          refundAllocatedMinor: 0,
        },
      }
    );
    const updates = pauseUpdates(Booking, (update) => Boolean(update.$inc && update.$inc.refundAllocatedMinor > 0));

    const results = await Promise.all([
      settle(
        paymentService.createRefund(
          adminActor,
          payments[0]._id,
          { amountMinor: 6000, reason: 'Policy split 1' },
          'test:policy-1'
        )
      ),
      settle(
        paymentService.createRefund(
          adminActor,
          payments[1]._id,
          { amountMinor: 6000, reason: 'Policy split 2' },
          'test:policy-2'
        )
      ),
    ]);
    updates.spy.mockRestore();

    expect(updates.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejection = results.find((result) => result.status === 'rejected');
    expect(rejection.reason.errorCode).toBe('REFUND_EXCEEDS_POLICY');

    const winner = results.find((result) => result.status === 'fulfilled').value;
    const otherPayment = payments.find((payment) => payment._id.toString() !== winner.payment.toString());
    await paymentService.markRefundCompleted(adminActor, winner._id, 'test:policy-complete', 'BANK-POLICY-1');
    const bookingAfterFirst = await Booking.findById(bookingId).lean();
    expect(bookingAfterFirst.refundAllocatedMinor).toBe(6000);

    const tooMuch = await settle(
      paymentService.createRefund(
        adminActor,
        otherPayment._id,
        { amountMinor: 5000, reason: 'Over shared cap' },
        'test:policy-too-much'
      )
    );
    expect(tooMuch.status).toBe('rejected');
    expect(tooMuch.reason.errorCode).toBe('REFUND_EXCEEDS_POLICY');

    const remaining = await paymentService.createRefund(
      adminActor,
      otherPayment._id,
      { amountMinor: 4000, reason: 'Remaining shared cap' },
      'test:policy-remaining'
    );
    expect(remaining.status).toBe('pending');

    const booking = await Booking.findById(bookingId).lean();
    const pendingAmount = await Refund.aggregate([
      { $match: { booking: new mongoose.Types.ObjectId(bookingId), status: 'pending' } },
      { $group: { _id: null, total: { $sum: '$amountMinor' } } },
    ]);
    expect(booking.refundAllocatedMinor).toBe(10000);
    expect(pendingAmount[0].total).toBe(4000);
  });

  test('a completed partial policy refund is marked refunded even when the payment is not fully refunded', async () => {
    const { bookingId } = await createBooking();
    const [payment] = await insertSucceededPayments(bookingId, [20000]);
    await Booking.updateOne(
      { _id: bookingId },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancellationReason: 'Partial policy test',
          paymentStatus: 'paid',
          refundStatus: 'pending',
          refundAmountMinor: 10000,
          refundAllocatedMinor: 0,
        },
      }
    );

    const refund = await paymentService.createRefund(
      adminActor,
      payment._id,
      { amountMinor: 10000, reason: '50 percent policy refund' },
      'test:partial-policy'
    );
    await paymentService.markRefundCompleted(adminActor, refund._id, 'test:partial-policy-complete', 'BANK-POLICY-2');

    const savedPayment = await Payment.findById(payment._id).lean();
    const savedBooking = await Booking.findById(bookingId).lean();
    expect(savedPayment).toMatchObject({ status: 'partially_refunded', refundedAmountMinor: 10000 });
    expect(savedBooking).toMatchObject({
      paymentStatus: 'partially_refunded',
      refundStatus: 'refunded',
      refundAmountMinor: 10000,
      refundAllocatedMinor: 10000,
    });
  });

  test('concurrent completions atomically consume reservations and credit the invoice', async () => {
    const { bookingId } = await createBooking();
    const invoice = await issueInvoice(bookingId);
    const payment = await createSucceededPayment({ bookingId });
    const first = await paymentService.createRefund(
      adminActor,
      payment._id,
      { amountMinor: 10000, reason: 'First half' },
      'test:first-half'
    );
    const second = await paymentService.createRefund(
      adminActor,
      payment._id,
      { amountMinor: 10000, reason: 'Second half' },
      'test:second-half'
    );
    const updates = pauseUpdates(Payment, (update) => Boolean(update.$inc && update.$inc.reservedRefundMinor < 0));

    const results = await Promise.all([
      settle(paymentService.markRefundCompleted(adminActor, first._id, 'test:complete-1', 'BANK-1')),
      settle(paymentService.markRefundCompleted(adminActor, second._id, 'test:complete-2', 'BANK-2')),
    ]);
    updates.spy.mockRestore();

    expect(updates.waitingCount()).toBe(2);
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);

    const savedPayment = await Payment.findById(payment._id).lean();
    const savedBooking = await Booking.findById(bookingId).lean();
    const refreshedInvoice = await Invoice.findById(invoice._id).lean();
    const refundCreditNotes = await CreditNote.find({ source: 'refund', invoice: invoice._id }).lean();

    expect(savedPayment).toMatchObject({
      status: 'refunded',
      refundedAmountMinor: 20000,
      reservedRefundMinor: 0,
    });
    expect(savedBooking).toMatchObject({
      paymentStatus: 'refunded',
      refundStatus: 'refunded',
      refundAllocatedMinor: 20000,
    });
    expect(refreshedInvoice).toMatchObject({
      amountPaidMinor: 0,
      creditedMinor: 20000,
      balanceMinor: 0,
      status: 'credited',
    });
    expect(refundCreditNotes).toHaveLength(2);
    expect(refundCreditNotes.reduce((sum, note) => sum + note.amountMinor, 0)).toBe(20000);
  });

  test('refunding one of two payments does not mark the whole booking refunded', async () => {
    const { bookingId } = await createBooking();
    const payments = await insertSucceededPayments(bookingId, [10000, 10000]);

    const firstRefund = await paymentService.createRefund(
      adminActor,
      payments[0]._id,
      { amountMinor: 10000, reason: 'Refund first payment' },
      'test:split-refund-1'
    );
    await paymentService.markRefundCompleted(adminActor, firstRefund._id, 'test:split-complete-1', 'BANK-SPLIT-1');

    const afterFirst = await Booking.findById(bookingId).lean();
    expect(afterFirst).toMatchObject({
      paymentStatus: 'partially_refunded',
      refundStatus: 'refunded',
      refundAllocatedMinor: 10000,
    });

    const secondRefund = await paymentService.createRefund(
      adminActor,
      payments[1]._id,
      { amountMinor: 10000, reason: 'Refund second payment' },
      'test:split-refund-2'
    );
    await paymentService.markRefundCompleted(adminActor, secondRefund._id, 'test:split-complete-2', 'BANK-SPLIT-2');

    const afterSecond = await Booking.findById(bookingId).lean();
    expect(afterSecond).toMatchObject({
      paymentStatus: 'refunded',
      refundStatus: 'refunded',
      refundAllocatedMinor: 20000,
    });
  });

  test('manual completion requires an evidence reference and is restricted to manual refunds', async () => {
    const { bookingId } = await createBooking();
    const payment = await createSucceededPayment({ bookingId, provider: 'paynow' });
    const refund = await paymentService.createRefund(
      adminActor,
      payment._id,
      { amountMinor: 5000, reason: 'Manual refund' },
      'test:manual-evidence'
    );

    const missingEvidence = await request(app)
      .post(`/v1/refunds/${refund._id}/complete`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(400);
    expect(missingEvidence.body.errorCode).toBe('VALIDATION_ERROR');

    const failed = await paymentService.failRefund(
      refund,
      { failureCode: 'TEST_FAILURE', failureMessage: 'Simulated failure' },
      adminActor,
      'test:manual-fail'
    );
    expect(failed.status).toBe('failed');

    const manualFailed = await request(app)
      .post(`/v1/refunds/${refund._id}/complete`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ evidenceReference: 'BANK-SHOULD-NOT-WORK' })
      .expect(409);
    expect(manualFailed.body.errorCode).toBe('REFUND_INVALID_TRANSITION');

    const verifiedLateSuccess = await paymentService.completeRefund(
      failed,
      { providerStatus: 'succeeded' },
      null,
      'test:verified-late-success',
      { providerVerified: true }
    );
    expect(verifiedLateSuccess.status).toBe('succeeded');
  });

  test('a pending Stripe refund cannot be completed manually', async () => {
    const { bookingId } = await createBooking();
    const payment = await createSucceededPayment({ bookingId, provider: 'stripe', method: 'card' });
    jest.spyOn(mockProvider, 'refundPayment').mockResolvedValueOnce({
      status: 'pending',
      providerRefundId: 're_pending_manual_check',
      providerStatus: 'pending',
    });
    const refund = await paymentService.createRefund(
      adminActor,
      payment._id,
      { amountMinor: 5000, reason: 'Pending stripe refund' },
      'test:stripe-pending-manual'
    );

    const response = await request(app)
      .post(`/v1/refunds/${refund._id}/complete`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ evidenceReference: 'BANK-STRIPE-NOT-ALLOWED' })
      .expect(409);
    expect(response.body.errorCode).toBe('REFUND_MANUAL_ONLY');
  });

  test('concurrent manual credit notes atomically accumulate on the invoice', async () => {
    const { bookingId } = await createBooking();
    const invoice = await issueInvoice(bookingId);
    const updates = pauseUpdates(Invoice, (update) => Boolean(update.$inc && update.$inc.creditedMinor > 0));

    const results = await Promise.all([
      settle(
        invoiceService.issueCreditNote({
          invoiceId: invoice._id,
          amountMinor: 6000,
          reason: 'Credit one',
          actor: adminActor,
          requestId: 'test:credit-one',
        })
      ),
      settle(
        invoiceService.issueCreditNote({
          invoiceId: invoice._id,
          amountMinor: 6000,
          reason: 'Credit two',
          actor: adminActor,
          requestId: 'test:credit-two',
        })
      ),
    ]);
    updates.spy.mockRestore();

    expect(updates.waitingCount()).toBe(2);
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);

    const savedInvoice = await Invoice.findById(invoice._id).lean();
    expect(savedInvoice).toMatchObject({
      creditedMinor: 12000,
      balanceMinor: 8000,
      status: 'partially_credited',
    });
    expect(await CreditNote.countDocuments({ invoice: invoice._id })).toBe(2);
  });
});
