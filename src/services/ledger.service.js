const { LedgerEntry } = require('../models');

const createEntry = async (entry, session = null) => {
  try {
    return await LedgerEntry.findOneAndUpdate(
      { dedupeKey: entry.dedupeKey },
      { $setOnInsert: entry },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, ...(session && { session }) }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const query = LedgerEntry.findOne({ dedupeKey: entry.dedupeKey });
    if (session) query.session(session);
    return query;
  }
};

const recordCharge = (payment, actor) =>
  createEntry({
    dedupeKey: `charge:${payment._id}`,
    type: 'charge',
    direction: 'in',
    account: 'platform_cash',
    amountMinor: payment.receivedAmountMinor || payment.amountMinor,
    currency: payment.currency,
    payment: payment._id,
    booking: payment.booking,
    description: `Payment ${payment.reference} received via ${payment.provider}`,
    createdBy: actor && actor.id,
    metadata: { provider: payment.provider, providerPaymentId: payment.providerPaymentId },
  });

const recordRefund = (refund, actor) =>
  createEntry({
    dedupeKey: `refund:${refund._id}`,
    type: 'refund',
    direction: 'out',
    account: 'customer_refund',
    amountMinor: refund.amountMinor,
    currency: refund.currency,
    payment: refund.payment,
    booking: refund.booking,
    refund: refund._id,
    description: `Refund ${refund.reference} (${refund.trigger})`,
    createdBy: actor && actor.id,
    metadata: { provider: refund.provider, providerRefundId: refund.providerRefundId },
  });

const recordPayout = (payout, actor, session = null) =>
  createEntry(
    {
      dedupeKey: `payout:${payout._id}`,
      type: 'payout',
      direction: 'out',
      account: 'operator_payout',
      amountMinor: payout.amountMinor,
      currency: payout.currency,
      payout: payout._id,
      booking: payout.booking,
      description: `Payout ${payout.reference} to operator`,
      createdBy: actor && actor.id,
      metadata: { provider: payout.provider, providerTransferId: payout.providerTransferId },
    },
    session
  );

const recordAdjustment = (entry, session = null) =>
  createEntry(
    {
      dedupeKey: `adjustment:${entry.reference}`,
      type: 'adjustment',
      direction: entry.direction,
      account: entry.account || 'platform_cash',
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      payment: entry.payment || null,
      booking: entry.booking || null,
      refund: entry.refund || null,
      payout: entry.payout || null,
      description: entry.description,
      createdBy: entry.createdBy,
      metadata: entry.metadata,
    },
    session
  );

const recordPromoDiscount = (booking, actor) =>
  createEntry({
    dedupeKey: `promo_discount:${booking._id}`,
    type: 'promo_discount',
    direction: 'out',
    account: 'promo_discount',
    amountMinor: booking.promoDiscountMinor,
    currency: booking.currency,
    booking: booking._id,
    description: `Promotional discount ${booking.promoCode ? booking.promoCode : ''}`.trim(),
    createdBy: actor && actor.id,
    metadata: { promoCode: booking.promoCode || null, redemption: booking.promoRedemption || null },
  });

const recordGiftCardIssue = (giftCard, actor) =>
  createEntry({
    dedupeKey: `gift_card_issue:${giftCard._id}`,
    type: 'gift_card_issue',
    direction: 'in',
    account: 'gift_card_liability',
    amountMinor: giftCard.initialAmountMinor,
    currency: giftCard.currency,
    description: `Gift card ${giftCard.code} issued`,
    createdBy: actor && actor.id,
    metadata: { giftCard: giftCard._id },
  });

const recordGiftCardPurchase = (order, actor) =>
  createEntry({
    dedupeKey: `gift_card_purchase:${order._id}`,
    type: 'gift_card_purchase',
    direction: 'in',
    account: 'platform_cash',
    amountMinor: order.amountMinor,
    currency: order.currency,
    description: `Gift card order ${order.reference} paid`,
    createdBy: actor && actor.id,
    metadata: { giftCardOrder: order._id, provider: order.provider, providerPaymentId: order.providerPaymentId || null },
  });

const recordGiftCardReversal = (reversal, actor) => {
  const entries = [
    createEntry({
      dedupeKey: `gift_card_reversal_cash:${reversal._id}`,
      type: 'gift_card_reversal',
      direction: 'out',
      account: 'platform_cash',
      amountMinor: reversal.amountMinor,
      currency: reversal.currency,
      description: `Gift-card order ${reversal.order} ${reversal.kind} reversal`,
      createdBy: actor && (actor._id || actor.id),
      metadata: {
        giftCardOrder: reversal.order,
        giftCard: reversal.giftCard,
        providerReversalId: reversal.providerReversalId,
        kind: reversal.kind,
        appliedMinor: reversal.appliedMinor,
        shortfallMinor: reversal.shortfallMinor,
      },
    }),
  ];
  if (reversal.appliedMinor > 0) {
    entries.push(
      createEntry({
        dedupeKey: `gift_card_reversal_liability:${reversal._id}`,
        type: 'gift_card_reversal',
        direction: 'out',
        account: 'gift_card_liability',
        amountMinor: reversal.appliedMinor,
        currency: reversal.currency,
        description: `Gift-card liability reversed for order ${reversal.order}`,
        createdBy: actor && (actor._id || actor.id),
        metadata: {
          giftCardOrder: reversal.order,
          giftCard: reversal.giftCard,
          providerReversalId: reversal.providerReversalId,
          kind: reversal.kind,
        },
      })
    );
  }
  return Promise.all(entries);
};

const recordGiftCardRedemption = (giftCard, booking, transaction, actor) =>
  createEntry({
    dedupeKey: `gift_card_redeem:${transaction._id}`,
    type: 'gift_card_redeem',
    direction: 'in',
    account: 'platform_cash',
    amountMinor: transaction.amountMinor,
    currency: transaction.currency,
    booking: booking ? booking._id : null,
    description: `Gift card ${giftCard.code} redeemed`,
    createdBy: actor && actor.id,
    metadata: { giftCard: giftCard._id, transaction: transaction._id },
  });

const recordGiftCardVoid = (giftCard, amountMinor, actor) =>
  createEntry({
    dedupeKey: `gift_card_void:${giftCard._id}:${giftCard.voidedAt ? giftCard.voidedAt.getTime() : Date.now()}`,
    type: 'gift_card_void',
    direction: 'out',
    account: 'gift_card_liability',
    amountMinor,
    currency: giftCard.currency,
    description: `Gift card ${giftCard.code} outstanding balance voided`,
    createdBy: actor && actor.id,
    metadata: { giftCard: giftCard._id },
  });

const summarize = async (filter = {}) => {
  const rows = await LedgerEntry.aggregate([
    { $match: filter },
    {
      $group: {
        _id: { currency: '$currency', type: '$type', direction: '$direction' },
        totalMinor: { $sum: '$amountMinor' },
      },
    },
    { $sort: { '_id.currency': 1 } },
  ]);

  const byCurrency = new Map();
  rows.forEach((row) => {
    const { currency, type, direction } = row._id;
    if (!byCurrency.has(currency)) {
      byCurrency.set(currency, {
        currency,
        chargesMinor: 0,
        refundsMinor: 0,
        payoutsMinor: 0,
        adjustmentsInMinor: 0,
        adjustmentsOutMinor: 0,
        netMinor: 0,
      });
    }
    const totals = byCurrency.get(currency);
    if (type === 'charge') totals.chargesMinor += row.totalMinor;
    if (type === 'refund') totals.refundsMinor += row.totalMinor;
    if (type === 'payout') totals.payoutsMinor += row.totalMinor;
    if (type === 'adjustment' && direction === 'in') totals.adjustmentsInMinor += row.totalMinor;
    if (type === 'adjustment' && direction === 'out') totals.adjustmentsOutMinor += row.totalMinor;
    totals.netMinor =
      totals.chargesMinor +
      totals.adjustmentsInMinor -
      totals.refundsMinor -
      totals.payoutsMinor -
      totals.adjustmentsOutMinor;
  });

  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
};

const getBalance = async (currency) => {
  const totals = await summarize({ currency });
  return totals.length ? totals[0].netMinor : 0;
};

const list = async (filter, options) =>
  LedgerEntry.paginate(filter, { ...options, sortBy: options.sortBy || 'createdAt:desc' });

module.exports = {
  createEntry,
  recordCharge,
  recordRefund,
  recordPayout,
  recordAdjustment,
  recordPromoDiscount,
  recordGiftCardIssue,
  recordGiftCardPurchase,
  recordGiftCardReversal,
  recordGiftCardRedemption,
  recordGiftCardVoid,
  summarize,
  getBalance,
  list,
};
