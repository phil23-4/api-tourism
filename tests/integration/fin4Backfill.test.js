const mongoose = require('mongoose');
const setupTestDB = require('../utils/setupTestDB');
const { Booking, GiftCard, PayoutAvailability } = require('../../src/models');
const { rebuild } = require('../../scripts/backfill-fin4');

setupTestDB();

test('the FIN-4 backfill defaults legacy gift-card fields and creates payout locks idempotently', async () => {
  const giftCard = await GiftCard.create({
    code: 'GIFT-FIN4-BACKFILL',
    initialAmountMinor: 5000,
    balanceMinor: 5000,
    currency: 'USD',
    status: 'active',
  });
  const booking = await Booking.create({
    user: new mongoose.Types.ObjectId(),
    tour: new mongoose.Types.ObjectId(),
    departureDate: new Date(),
    partySize: 1,
    unitPriceMinor: 5000,
    totalPriceMinor: 5000,
    currency: 'USD',
    cancellationPolicy: { freeCancellationHours: 24, refundPercentage: 100 },
  });
  await GiftCard.collection.updateOne({ _id: giftCard._id }, { $unset: { version: '' } });
  await Booking.collection.updateOne(
    { _id: booking._id },
    { $unset: { giftCardRefundDueMinor: '', giftCardRefundedMinor: '' } }
  );

  const dryRun = await rebuild({ dryRun: true });
  expect(dryRun).toMatchObject({ missingVersions: 1, missingBookingFields: 1, dryRun: true });
  expect((await GiftCard.collection.findOne({ _id: giftCard._id })).version).toBeUndefined();
  expect((await Booking.collection.findOne({ _id: booking._id })).giftCardRefundedMinor).toBeUndefined();
  expect(await PayoutAvailability.countDocuments()).toBe(0);

  await rebuild();
  expect((await GiftCard.collection.findOne({ _id: giftCard._id })).version).toBe(0);
  expect(await Booking.collection.findOne({ _id: booking._id })).toMatchObject({
    giftCardRefundDueMinor: 0,
    giftCardRefundedMinor: 0,
  });
  expect((await PayoutAvailability.find().sort({ currency: 1 }).lean()).map((row) => row.currency)).toEqual(['USD', 'ZiG']);

  expect(await rebuild()).toMatchObject({ missingVersions: 0, missingBookingFields: 0 });
  expect(await PayoutAvailability.countDocuments()).toBe(2);
});
