const mongoose = require('mongoose');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, Payment, Refund } = require('../../src/models');
const { rebuild } = require('../../scripts/backfill-refund-allocations');

setupTestDB();

describe('refund reservation backfill', () => {
  test('rebuilds pending payment reservations and booking allocations from refunds', async () => {
    const userId = new mongoose.Types.ObjectId();
    const bookingId = new mongoose.Types.ObjectId();
    const paymentId = new mongoose.Types.ObjectId();
    const baseRefund = {
      payment: paymentId,
      booking: bookingId,
      user: userId,
      provider: 'paynow',
      currency: 'USD',
      manual: true,
      overridePolicy: false,
      metadata: {},
    };

    await Payment.collection.insertOne({
      _id: paymentId,
      reference: 'PAY-MIGRATION-1',
      booking: bookingId,
      user: userId,
      provider: 'paynow',
      currency: 'USD',
      amountMinor: 20000,
      receivedAmountMinor: 20000,
      refundedAmountMinor: 0,
      reservedRefundMinor: 0,
      status: 'succeeded',
      active: false,
    });
    await Booking.collection.insertOne({ _id: bookingId, refundAllocatedMinor: 0 });
    await Refund.collection.insertMany([
      {
        ...baseRefund,
        _id: new mongoose.Types.ObjectId(),
        reference: 'REF-MIGRATION-PENDING',
        amountMinor: 5000,
        status: 'pending',
      },
      {
        ...baseRefund,
        _id: new mongoose.Types.ObjectId(),
        reference: 'REF-MIGRATION-SUCCEEDED',
        amountMinor: 10000,
        status: 'succeeded',
      },
      {
        ...baseRefund,
        _id: new mongoose.Types.ObjectId(),
        reference: 'REF-MIGRATION-FAILED',
        amountMinor: 3000,
        status: 'failed',
      },
    ]);

    await rebuild();

    const payment = await Payment.findById(paymentId).lean();
    const booking = await Booking.findById(bookingId).lean();
    expect(payment.reservedRefundMinor).toBe(5000);
    expect(booking.refundAllocatedMinor).toBe(15000);
  });
});
