const request = require('supertest');
const mongoose = require('mongoose');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const {
  Booking,
  CreditNote,
  GiftCard,
  GiftCardOrder,
  GiftCardOrderReversal,
  GiftCardTransaction,
  Invoice,
  LedgerEntry,
  Payment,
  PaymentDispute,
  Payout,
  PayoutAccount,
  PayoutAvailability,
  Refund,
  SettlementEntry,
  SettlementReport,
  Tour,
} = require('../../src/models');
const { userOne, admin, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken } = require('../fixtures/token.fixture');
const { deferred } = require('../utils/interleaving');
const bookingService = require('../../src/services/booking.service');
const giftCardService = require('../../src/services/giftCard.service');
const giftCardPurchaseService = require('../../src/services/giftCardPurchase.service');
const invoiceService = require('../../src/services/invoice.service');
const ledgerService = require('../../src/services/ledger.service');
const paymentService = require('../../src/services/payment.service');
const payoutService = require('../../src/services/payout.service');
const { mockProvider } = require('../../src/services/payments');

jest.setTimeout(30000);
setupTestDB();

const owner = { id: userOne._id.toString(), role: 'user' };
const adminActor = { id: admin._id.toString(), role: 'admin' };
let sequence = 0;
const nextSequence = () => {
  sequence += 1;
  return `${Date.now()}-${sequence}`;
};

const futureDate = (days = 30) => {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
};

const createTour = () =>
  Tour.create({
    name: 'FIN-4 financial invariants tour',
    duration: 3,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used for gift-card, payout, and invoice invariants.',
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
    .expect(201);
  return { tour, bookingId: response.body.booking.id };
};

const createGiftCard = ({ amountMinor = 10000, currency = 'USD', balanceMinor = amountMinor } = {}) =>
  GiftCard.create({
    code: `GIFT-FIN4-${nextSequence()}`,
    initialAmountMinor: amountMinor,
    balanceMinor,
    currency,
    status: balanceMinor === 0 ? 'depleted' : 'active',
  });

const createLedgerCharge = (amountMinor, currency = 'USD') =>
  LedgerEntry.create({
    dedupeKey: `test:fin4:charge:${nextSequence()}`,
    type: 'charge',
    direction: 'in',
    account: 'platform_cash',
    amountMinor,
    currency,
    description: 'FIN-4 availability test charge',
  });

const createSucceededStripePayment = async (bookingId) => {
  const created = await paymentService.createPayment(owner, { booking: bookingId, provider: 'stripe' }, 'fin4:payment');
  const payment = await Payment.findById(created.payment._id);
  return paymentService.markPaymentSucceeded(
    payment,
    {
      amountMinor: payment.amountMinor,
      amountReceivedMinor: payment.amountMinor,
      currency: payment.currency,
      providerStatus: 'succeeded',
      providerPaymentId: payment.providerPaymentId,
      providerChargeId: `ch_fin4_${payment._id}`,
    },
    owner,
    'fin4:payment'
  );
};

const createFulfilledGiftCardOrder = async ({ amountMinor = 2500, balanceMinor = amountMinor } = {}) => {
  const orderId = new mongoose.Types.ObjectId();
  const receipt = nextSequence();
  const order = await GiftCardOrder.create({
    _id: orderId,
    reference: `GCO-FIN4-${nextSequence()}`,
    amountMinor,
    currency: 'USD',
    provider: 'stripe',
    method: 'card',
    purchaserName: 'Gift Buyer',
    purchaserEmail: 'buyer@example.com',
    recipientName: 'Gift Recipient',
    recipientEmail: 'recipient@example.com',
    status: 'fulfilled',
    paidAt: new Date(),
    fulfilledAt: new Date(),
    providerPaymentId: `pi_fin4_${receipt}`,
    providerChargeId: `ch_fin4_${receipt}`,
    receiptTokenHash: `fin4-receipt-${receipt}`,
    receiptTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  const giftCard = await GiftCard.create({
    code: `GIFT-FIN4-ORDER-${nextSequence()}`,
    initialAmountMinor: amountMinor,
    balanceMinor,
    currency: 'USD',
    status: balanceMinor > 0 ? 'active' : 'depleted',
    sourceOrder: order._id,
  });
  await GiftCardOrder.updateOne({ _id: order._id }, { $set: { giftCard: giftCard._id } });
  return {
    order: await GiftCardOrder.findById(order._id),
    giftCard,
  };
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

const pauseFirstUpdate = (Model, matches) => {
  const entered = deferred();
  const gate = deferred();
  const original = Model.findOneAndUpdate;
  let paused = false;
  const spy = jest.spyOn(Model, 'findOneAndUpdate').mockImplementation(function pauseUpdate(filter, update, options) {
    if (!paused && matches(update)) {
      paused = true;
      entered.resolve();
      return gate.promise.then(() => original.call(this, filter, update, options));
    }
    return original.call(this, filter, update, options);
  });
  return { spy, entered: entered.promise, release: gate.resolve };
};

beforeEach(async () => {
  mockProvider.reset();
  await insertUsers([userOne, admin]);
});

describe('FIN-4 gift-card redemption and cancellation invariants', () => {
  test('concurrent redemptions conserve the card debit and booking credit', async () => {
    const giftCard = await createGiftCard({ amountMinor: 20000 });
    const { bookingId } = await createBooking();
    const updates = pauseUpdates(GiftCard, (update) => Boolean(update.$inc && update.$inc.balanceMinor < 0), 2);

    const results = await Promise.all([
      settle(
        giftCardService.redeemForBooking({
          bookingId,
          code: giftCard.code,
          actor: owner,
          operationKey: 'fin4-redeem-race-a',
        })
      ),
      settle(
        giftCardService.redeemForBooking({
          bookingId,
          code: giftCard.code,
          actor: owner,
          operationKey: 'fin4-redeem-race-b',
        })
      ),
    ]);

    expect(updates.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.errorCode).toBe('GIFT_CARD_BOOKING_NOT_ELIGIBLE');
    const booking = await Booking.findById(bookingId).lean();
    const card = await GiftCard.findById(giftCard._id).lean();
    expect(booking).toMatchObject({
      giftCardCreditMinor: 20000,
      amountDueMinor: 0,
      paymentStatus: 'paid',
      status: 'confirmed',
    });
    expect(card).toMatchObject({ balanceMinor: 0, status: 'depleted' });
    expect(await GiftCardTransaction.countDocuments({ booking: bookingId, type: 'redeem' })).toBe(1);
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'gift_card_redeem' })).toBe(1);
  });

  test('a redemption operation key replays one debit and rejects a different code', async () => {
    const card = await createGiftCard({ amountMinor: 5000 });
    const other = await createGiftCard({ amountMinor: 5000 });
    const { bookingId } = await createBooking();

    const first = await giftCardService.redeemForBooking({
      bookingId,
      code: card.code,
      actor: owner,
      operationKey: 'fin4-redeem-retry-key',
    });
    const replay = await giftCardService.redeemForBooking({
      bookingId,
      code: card.code,
      actor: owner,
      operationKey: 'fin4-redeem-retry-key',
    });
    expect(first.replayed).toBeUndefined();
    expect(replay.replayed).toBe(true);
    expect(replay.transaction._id.toString()).toBe(first.transaction._id.toString());
    expect(await GiftCardTransaction.countDocuments({ booking: bookingId, type: 'redeem' })).toBe(1);
    expect((await GiftCard.findById(card._id)).balanceMinor).toBe(0);
    expect((await Booking.findById(bookingId)).giftCardCreditMinor).toBe(5000);

    await expect(
      giftCardService.redeemForBooking({
        bookingId,
        code: other.code,
        actor: owner,
        operationKey: 'fin4-redeem-retry-key',
      })
    ).rejects.toMatchObject({ errorCode: 'GIFT_CARD_OPERATION_CONFLICT' });
    expect((await GiftCard.findById(other._id)).balanceMinor).toBe(5000);
  });

  test('a ledger failure during redemption rolls back every write and can be retried', async () => {
    const card = await createGiftCard({ amountMinor: 5000 });
    const { bookingId } = await createBooking();
    const spy = jest
      .spyOn(ledgerService, 'recordGiftCardRedemption')
      .mockRejectedValueOnce(new Error('injected gift-card ledger failure'));

    const failed = await settle(
      giftCardService.redeemForBooking({
        bookingId,
        code: card.code,
        actor: owner,
        operationKey: 'fin4-redeem-rollback-key',
      })
    );
    expect(failed.status).toBe('rejected');
    expect(failed.reason.message).toContain('injected');
    expect((await GiftCard.findById(card._id)).balanceMinor).toBe(5000);
    expect((await Booking.findById(bookingId)).giftCardCreditMinor).toBe(0);
    expect(await GiftCardTransaction.countDocuments({ booking: bookingId })).toBe(0);
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'gift_card_redeem' })).toBe(0);

    spy.mockRestore();
    const retried = await giftCardService.redeemForBooking({
      bookingId,
      code: card.code,
      actor: owner,
      operationKey: 'fin4-redeem-rollback-key',
    });
    expect(retried.transaction.amountMinor).toBe(5000);
    expect((await GiftCard.findById(card._id)).balanceMinor).toBe(0);
    expect((await Booking.findById(bookingId)).giftCardCreditMinor).toBe(5000);
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'gift_card_redeem' })).toBe(1);
  });

  test('a concurrent void cannot overwrite a redemption debit or booking credit', async () => {
    const card = await createGiftCard({ amountMinor: 10000 });
    const { bookingId } = await createBooking();
    const gate = pauseFirstUpdate(GiftCard, (update) =>
      Boolean(update.$set && update.$set.status === 'void' && update.$inc && update.$inc.version)
    );

    const voidPromise = settle(
      giftCardService.voidGiftCard({
        giftCardId: card._id,
        reason: 'Concurrent void test',
        actor: adminActor,
      })
    );
    await gate.entered;
    const redeemed = await giftCardService.redeemForBooking({
      bookingId,
      code: card.code,
      actor: owner,
      operationKey: 'fin4-void-race-redemption',
    });
    gate.release();
    const voided = await voidPromise;

    expect(redeemed.transaction.amountMinor).toBe(10000);
    const booking = await Booking.findById(bookingId).lean();
    const savedCard = await GiftCard.findById(card._id).lean();
    expect(booking).toMatchObject({ giftCardCreditMinor: 10000, amountDueMinor: 10000 });
    expect(savedCard.balanceMinor).toBe(0);
    expect(savedCard.status).toBe('void');
    expect(voided.status).toBe('fulfilled');
    expect(await GiftCardTransaction.countDocuments({ booking: bookingId, type: 'redeem' })).toBe(1);
  });

  test('fully gift-card-funded cancellation restores all credited value', async () => {
    const card = await createGiftCard({ amountMinor: 20000 });
    const { bookingId } = await createBooking();
    await giftCardService.redeemForBooking({
      bookingId,
      code: card.code,
      actor: owner,
      operationKey: 'fin4-cancel-full-gift',
    });
    expect((await Booking.findById(bookingId)).paymentStatus).toBe('paid');

    const cancelled = await bookingService.cancelBooking(owner, bookingId, 'Changed plans', 'fin4:cancel');
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      refundStatus: 'refunded',
      refundAmountMinor: 20000,
      giftCardRefundedMinor: 20000,
    });
    expect(await GiftCard.findById(card._id)).toMatchObject({
      status: 'active',
      balanceMinor: 20000,
    });
    expect(await Refund.countDocuments({ booking: bookingId })).toBe(0);
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'gift_card_refund' })).toBe(1);
  });

  test('cancellation restores the gift-card share by policy and refunds only the remaining cash share', async () => {
    const card = await createGiftCard({ amountMinor: 5000 });
    const { bookingId } = await createBooking();
    await giftCardService.redeemForBooking({
      bookingId,
      code: card.code,
      actor: owner,
      operationKey: 'fin4-cancel-mixed-gift',
    });
    await createSucceededStripePayment(bookingId);

    const cancelled = await bookingService.cancelBooking(owner, bookingId, 'Changed plans', 'fin4:cancel');
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      refundAmountMinor: 20000,
      refundStatus: 'refunded',
      giftCardRefundedMinor: 5000,
      refundAllocatedMinor: 20000,
    });
    expect((await GiftCard.findById(card._id)).balanceMinor).toBe(5000);
    const refund = await Refund.findOne({ booking: bookingId, trigger: 'cancellation' }).lean();
    expect(refund).toMatchObject({ status: 'succeeded', amountMinor: 15000 });
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'gift_card_refund' })).toBe(1);
    expect(await LedgerEntry.countDocuments({ booking: bookingId, type: 'refund' })).toBe(1);
  });

  test('hold expiry returns the credited gift-card value', async () => {
    const card = await createGiftCard({ amountMinor: 10000 });
    const { bookingId } = await createBooking();
    await giftCardService.redeemForBooking({
      bookingId,
      code: card.code,
      actor: owner,
      operationKey: 'fin4-expire-gift',
    });
    await Booking.updateOne({ _id: bookingId }, { $set: { holdExpiresAt: new Date(Date.now() - 60 * 1000) } });

    expect(await bookingService.expireHolds()).toBe(1);
    const booking = await Booking.findById(bookingId).lean();
    expect(booking).toMatchObject({ status: 'cancelled', giftCardRefundedMinor: 10000, refundAmountMinor: 10000 });
    expect(await GiftCard.findById(card._id)).toMatchObject({ status: 'active', balanceMinor: 10000 });
  });
});

describe('FIN-4 payout availability and settlement invariants', () => {
  test('availability includes fees, refunds, disputes, and gift-card liabilities', async () => {
    await createLedgerCharge(10000);
    const giftCard = await createGiftCard({ amountMinor: 4000 });
    await LedgerEntry.create({
      dedupeKey: `test:fin4:gift-purchase:${nextSequence()}`,
      type: 'gift_card_purchase',
      direction: 'in',
      account: 'platform_cash',
      amountMinor: 4000,
      currency: 'USD',
      description: 'FIN-4 gift-card purchase cash',
    });
    const report = await SettlementReport.create({
      reportKey: `fin4-report-${nextSequence()}`,
      provider: 'stripe',
      periodStart: new Date(Date.now() - 24 * 60 * 60 * 1000),
      periodEnd: new Date(),
      rowCount: 1,
      checksum: `fin4-checksum-${nextSequence()}`,
    });
    await SettlementEntry.create({
      report: report._id,
      provider: 'stripe',
      providerTransactionId: `pi_fin4_fee_${nextSequence()}`,
      type: 'payment',
      amountMinor: 10000,
      currency: 'USD',
      status: 'settled',
      occurredAt: new Date(),
      feeMinor: 500,
    });
    const pendingPayout = await Payout.create({
      reference: `PO-FIN4-PENDING-${nextSequence()}`,
      recipient: userOne._id,
      amountMinor: 500,
      currency: 'USD',
      provider: 'manual',
      status: 'pending',
      requestedBy: admin._id,
    });
    await Refund.create({
      reference: `REF-FIN4-PENDING-${nextSequence()}`,
      payment: new mongoose.Types.ObjectId(),
      booking: new mongoose.Types.ObjectId(),
      user: userOne._id,
      provider: 'stripe',
      currency: 'USD',
      amountMinor: 1000,
      status: 'pending',
    });
    await PaymentDispute.create({
      provider: 'stripe',
      providerDisputeId: `dp_fin4_${nextSequence()}`,
      payment: new mongoose.Types.ObjectId(),
      booking: new mongoose.Types.ObjectId(),
      currency: 'USD',
      amountMinor: 1500,
      status: 'open',
    });

    const availability = await ledgerService.getPayoutAvailability('USD');
    expect(availability).toMatchObject({
      currency: 'USD',
      ledgerNetMinor: 10000,
      giftCardCashMinor: 4000,
      giftCardLiabilityMinor: 4000,
      providerFeesMinor: 500,
      pendingRefundsMinor: 1000,
      disputeHoldMinor: 1500,
      reservedPayoutsMinor: 500,
      availableMinor: 6500,
    });
    expect(giftCard.balanceMinor).toBe(4000);

    await expect(
      payoutService.createPayout(
        adminActor,
        {
          recipient: userOne._id.toString(),
          amountMinor: 6501,
          currency: 'USD',
          provider: 'manual',
        },
        'fin4:availability-too-much'
      )
    ).rejects.toMatchObject({ errorCode: 'PAYOUT_INSUFFICIENT_BALANCE' });
    const created = await payoutService.createPayout(
      adminActor,
      {
        recipient: userOne._id.toString(),
        amountMinor: 6500,
        currency: 'USD',
        provider: 'manual',
      },
      'fin4:availability-exact'
    );
    expect(created).toMatchObject({ status: 'pending', amountMinor: 6500 });
    expect((await ledgerService.getPayoutAvailability('USD')).availableMinor).toBe(0);
    expect(pendingPayout.status).toBe('pending');
  });

  test('concurrent payout creation atomically reserves funds once', async () => {
    await createLedgerCharge(10000);
    const updates = pauseUpdates(PayoutAvailability, (update) => Boolean(update.$inc && update.$inc.revision === 1), 2);
    const results = await Promise.all([
      settle(
        payoutService.createPayout(
          adminActor,
          { recipient: userOne._id.toString(), amountMinor: 8000, currency: 'USD', provider: 'manual' },
          'fin4:payout-race-a'
        )
      ),
      settle(
        payoutService.createPayout(
          adminActor,
          { recipient: userOne._id.toString(), amountMinor: 8000, currency: 'USD', provider: 'manual' },
          'fin4:payout-race-b'
        )
      ),
    ]);
    expect(updates.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected.reason.errorCode).toBe('PAYOUT_INSUFFICIENT_BALANCE');
    expect(await Payout.countDocuments({ status: 'pending' })).toBe(1);
    const availability = await ledgerService.getPayoutAvailability('USD');
    expect(availability).toMatchObject({ reservedPayoutsMinor: 8000, availableMinor: 2000 });
  });

  test('settlement re-checks available funds and leaves an underfunded payout pending', async () => {
    await createLedgerCharge(10000);
    const payout = await payoutService.createPayout(
      adminActor,
      { recipient: userOne._id.toString(), amountMinor: 8000, currency: 'USD', provider: 'manual' },
      'fin4:settlement-check'
    );
    await Refund.create({
      reference: `REF-FIN4-BLOCK-SETTLE-${nextSequence()}`,
      payment: new mongoose.Types.ObjectId(),
      booking: new mongoose.Types.ObjectId(),
      user: userOne._id,
      provider: 'stripe',
      currency: 'USD',
      amountMinor: 3000,
      status: 'pending',
    });

    await expect(
      payoutService.markPayoutPaid(adminActor, payout._id, { reference: 'manual settlement' }, 'fin4:settle')
    ).rejects.toMatchObject({ errorCode: 'PAYOUT_INSUFFICIENT_BALANCE' });
    expect((await Payout.findById(payout._id)).status).toBe('pending');
    expect(await LedgerEntry.countDocuments({ type: 'payout', payout: payout._id })).toBe(0);

    await payoutService.failPayout(adminActor, payout._id, { reason: 'not enough funds' }, 'fin4:fail');
    expect((await ledgerService.getPayoutAvailability('USD')).availableMinor).toBe(7000);
  });

  test('a settlement ledger failure rolls back the paid state and retry records one payout', async () => {
    await createLedgerCharge(10000);
    const payout = await payoutService.createPayout(
      adminActor,
      { recipient: userOne._id.toString(), amountMinor: 3000, currency: 'USD', provider: 'manual' },
      'fin4:settlement-rollback'
    );
    const spy = jest.spyOn(ledgerService, 'recordPayout').mockRejectedValueOnce(new Error('injected payout ledger failure'));

    const failed = await settle(payoutService.markPayoutPaid(adminActor, payout._id, { reference: 'first' }, 'fin4:settle'));
    expect(failed.status).toBe('rejected');
    expect(failed.reason.message).toContain('injected');
    expect((await Payout.findById(payout._id)).status).toBe('pending');
    expect(await LedgerEntry.countDocuments({ type: 'payout', payout: payout._id })).toBe(0);

    spy.mockRestore();
    const paid = await payoutService.markPayoutPaid(adminActor, payout._id, { reference: 'second' }, 'fin4:settle-retry');
    expect(paid.status).toBe('paid');
    expect(await LedgerEntry.countDocuments({ type: 'payout', payout: payout._id })).toBe(1);
  });

  test('Stripe Connect payouts cannot bypass the recipient account onboarding state', async () => {
    await createLedgerCharge(10000);
    const payload = {
      recipient: userOne._id.toString(),
      amountMinor: 1000,
      currency: 'USD',
      provider: 'stripe_connect',
    };
    await expect(
      payoutService.createPayout(adminActor, { ...payload, providerAccountId: 'acct_untrusted' }, 'fin4:bypass')
    ).rejects.toMatchObject({ errorCode: 'PAYOUT_ACCOUNT_REQUIRED' });

    const account = await PayoutAccount.create({
      user: userOne._id,
      provider: 'stripe_connect',
      providerAccountId: 'acct_fin4_verified',
      status: 'onboarding',
      onboardingComplete: false,
      payoutsEnabled: false,
    });
    await expect(
      payoutService.createPayout(adminActor, { ...payload, providerAccountId: account.providerAccountId }, 'fin4:bypass')
    ).rejects.toMatchObject({ errorCode: 'PAYOUT_ACCOUNT_NOT_READY' });

    await PayoutAccount.updateOne(
      { _id: account._id },
      { $set: { status: 'active', onboardingComplete: true, payoutsEnabled: true } }
    );
    await expect(
      payoutService.createPayout(adminActor, { ...payload, providerAccountId: 'acct_someone_else' }, 'fin4:bypass')
    ).rejects.toMatchObject({ errorCode: 'PAYOUT_ACCOUNT_MISMATCH' });

    const created = await payoutService.createPayout(adminActor, payload, 'fin4:account-resolved');
    expect(created).toMatchObject({
      providerAccountId: 'acct_fin4_verified',
      status: 'paid',
    });
  });
});

describe('FIN-4 credit-note, invoice, and gift-card reversal invariants', () => {
  test('concurrent credit notes cannot exceed the invoice total', async () => {
    const { bookingId } = await createBooking();
    const invoice = await invoiceService.issueInvoice({
      bookingId,
      actor: adminActor,
      requestId: 'fin4:invoice',
    });
    const updates = pauseUpdates(Invoice, (update) => Boolean(update.$inc && update.$inc.creditedMinor > 0), 2);

    const results = await Promise.all([
      settle(
        invoiceService.issueCreditNote({
          invoiceId: invoice._id,
          amountMinor: 15000,
          reason: 'Credit one',
          actor: adminActor,
        })
      ),
      settle(
        invoiceService.issueCreditNote({
          invoiceId: invoice._id,
          amountMinor: 15000,
          reason: 'Credit two',
          actor: adminActor,
        })
      ),
    ]);
    expect(updates.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected.reason.errorCode).toBe('CREDIT_NOTE_EXCEEDS_INVOICE');
    const saved = await Invoice.findById(invoice._id).lean();
    expect(saved).toMatchObject({ creditedMinor: 15000, balanceMinor: 5000, status: 'partially_credited' });
    expect(await CreditNote.countDocuments({ invoice: invoice._id })).toBe(1);
  });

  test('a failed credit-note write rolls back the invoice increment and can be retried', async () => {
    const { bookingId } = await createBooking();
    const invoice = await invoiceService.issueInvoice({ bookingId, actor: adminActor, requestId: 'fin4:invoice' });
    const spy = jest.spyOn(CreditNote, 'create').mockRejectedValueOnce(new Error('injected credit-note failure'));

    const failed = await settle(
      invoiceService.issueCreditNote({
        invoiceId: invoice._id,
        amountMinor: 1000,
        reason: 'Rollback credit',
        actor: adminActor,
      })
    );
    expect(failed.status).toBe('rejected');
    expect((await Invoice.findById(invoice._id)).creditedMinor).toBe(0);
    expect(await CreditNote.countDocuments({ invoice: invoice._id })).toBe(0);

    spy.mockRestore();
    const retried = await invoiceService.issueCreditNote({
      invoiceId: invoice._id,
      amountMinor: 1000,
      reason: 'Retry credit',
      actor: adminActor,
    });
    expect(retried.creditNote.amountMinor).toBe(1000);
    expect((await Invoice.findById(invoice._id)).creditedMinor).toBe(1000);
    expect(await CreditNote.countDocuments({ invoice: invoice._id })).toBe(1);
  });

  test('a concurrent invoice void and credit note leave one consistent winner', async () => {
    const { bookingId } = await createBooking();
    const invoice = await invoiceService.issueInvoice({ bookingId, actor: adminActor, requestId: 'fin4:invoice' });
    const updates = pauseUpdates(
      Invoice,
      (update) => Boolean((update.$inc && update.$inc.creditedMinor > 0) || (update.$set && update.$set.status === 'void')),
      2
    );

    const results = await Promise.all([
      settle(invoiceService.voidInvoice({ invoiceId: invoice._id, reason: 'race', actor: adminActor })),
      settle(
        invoiceService.issueCreditNote({
          invoiceId: invoice._id,
          amountMinor: 1000,
          reason: 'Race credit',
          actor: adminActor,
        })
      ),
    ]);
    expect(updates.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const saved = await Invoice.findById(invoice._id).lean();
    const notes = await CreditNote.countDocuments({ invoice: invoice._id });
    expect([
      { status: 'void', creditedMinor: 0, notes: 0 },
      { status: 'partially_credited', creditedMinor: 1000, notes: 1 },
    ]).toContainEqual({ status: saved.status, creditedMinor: saved.creditedMinor, notes });
  });

  test('concurrent gift-card reversals reserve the order cap atomically', async () => {
    const { order, giftCard } = await createFulfilledGiftCardOrder({ amountMinor: 2500 });
    const updates = pauseUpdates(GiftCardOrder, (update) => Boolean(update.$set && update.$set.reversedMinor === 1500), 2);
    const results = await Promise.all([
      settle(
        giftCardPurchaseService.recordProviderReversal({
          order,
          kind: 'refund',
          providerReversalId: 're_fin4_race_a',
          amountMinor: 1500,
          currency: 'USD',
        })
      ),
      settle(
        giftCardPurchaseService.recordProviderReversal({
          order,
          kind: 'refund',
          providerReversalId: 're_fin4_race_b',
          amountMinor: 1500,
          currency: 'USD',
        })
      ),
    ]);
    expect(updates.waitingCount()).toBe(2);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected').reason.errorCode).toBe('GIFT_CARD_REVERSAL_EXCEEDS_ORDER');
    expect(await GiftCardOrderReversal.countDocuments({ order: order._id })).toBe(1);
    expect(await GiftCardOrderReversal.countDocuments({ order: order._id, status: 'completed' })).toBe(1);
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(1000);
    await GiftCardOrderReversal.findOne({ order: order._id }).then((reversal) => {
      expect(reversal.appliedMinor).toBe(1500);
      expect(reversal.shortfallMinor).toBe(0);
    });
    const savedOrder = await GiftCardOrder.findById(order._id).lean();
    expect(savedOrder).toMatchObject({ reversedMinor: 1500, status: 'fulfilled' });
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_reversal' })).toBe(2);
  });

  test('a pending reversal reserves its amount on resume and completes idempotently', async () => {
    const { order, giftCard } = await createFulfilledGiftCardOrder({ amountMinor: 2500 });
    const pending = await GiftCardOrderReversal.create({
      order: order._id,
      giftCard: giftCard._id,
      provider: 'stripe',
      kind: 'refund',
      providerReversalId: 're_fin4_resume',
      amountMinor: 1000,
      currency: 'USD',
      status: 'pending',
    });
    expect((await GiftCardOrder.findById(order._id)).reversedMinor).toBe(0);

    const result = await giftCardPurchaseService.recordProviderReversal({
      order,
      kind: 'refund',
      providerReversalId: 're_fin4_resume',
      amountMinor: 1000,
      currency: 'USD',
    });
    expect(result).toMatchObject({ replayed: false, reversal: { status: 'completed', appliedMinor: 1000 } });
    expect(result.reversal._id.toString()).toBe(pending._id.toString());
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(1500);
    expect(await GiftCardOrderReversal.countDocuments({ order: order._id })).toBe(1);
    expect((await GiftCardOrder.findById(order._id)).reversedMinor).toBe(1000);
    const replay = await giftCardPurchaseService.recordProviderReversal({
      order,
      kind: 'refund',
      providerReversalId: 're_fin4_resume',
      amountMinor: 1000,
      currency: 'USD',
    });
    expect(replay.replayed).toBe(true);
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(1500);
  });

  test('a ledger failure during reversal rolls back the card debit and reservation', async () => {
    const { order, giftCard } = await createFulfilledGiftCardOrder({ amountMinor: 2500 });
    const spy = jest
      .spyOn(ledgerService, 'recordGiftCardReversal')
      .mockRejectedValueOnce(new Error('injected reversal ledger failure'));
    const failed = await settle(
      giftCardPurchaseService.recordProviderReversal({
        order,
        kind: 'refund',
        providerReversalId: 're_fin4_rollback',
        amountMinor: 1000,
        currency: 'USD',
      })
    );
    expect(failed.status).toBe('rejected');
    expect(failed.reason.message).toContain('injected');
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(2500);
    expect(await GiftCardOrderReversal.countDocuments({ order: order._id })).toBe(0);
    expect((await GiftCardOrder.findById(order._id)).reversedMinor).toBe(0);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_reversal' })).toBe(0);

    spy.mockRestore();
    const retried = await giftCardPurchaseService.recordProviderReversal({
      order,
      kind: 'refund',
      providerReversalId: 're_fin4_rollback',
      amountMinor: 1000,
      currency: 'USD',
    });
    expect(retried).toMatchObject({ replayed: false, reversal: { status: 'completed', appliedMinor: 1000 } });
    expect((await GiftCard.findById(giftCard._id)).balanceMinor).toBe(1500);
    expect(await LedgerEntry.countDocuments({ type: 'gift_card_reversal' })).toBe(2);
  });
});
