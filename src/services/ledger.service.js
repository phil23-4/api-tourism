const mongoose = require('mongoose');
const { GiftCard, LedgerEntry, PaymentDispute, Payout, Refund, SettlementEntry } = require('../models');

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

const recordGiftCardIssue = (giftCard, actor, session = null) =>
  createEntry(
    {
      dedupeKey: `gift_card_issue:${giftCard._id}`,
      type: 'gift_card_issue',
      direction: 'in',
      account: 'gift_card_liability',
      amountMinor: giftCard.initialAmountMinor,
      currency: giftCard.currency,
      description: `Gift card ${giftCard.code} issued`,
      createdBy: actor && actor.id,
      metadata: { giftCard: giftCard._id },
    },
    session
  );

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

const recordGiftCardReversal = (reversal, actor, session = null) => {
  const entries = [
    {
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
    },
  ];
  if (reversal.appliedMinor > 0) {
    entries.push({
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
    });
  }
  // A MongoDB session cannot safely issue concurrent transaction operations.
  return entries.reduce((promise, entry) => promise.then(() => createEntry(entry, session)), Promise.resolve());
};

const recordGiftCardRedemption = (giftCard, booking, transaction, actor, session = null) =>
  createEntry(
    {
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
    },
    session
  );

const recordGiftCardRefund = (giftCard, booking, transaction, actor, session = null) =>
  createEntry(
    {
      dedupeKey: `gift_card_refund:${transaction._id}`,
      type: 'gift_card_refund',
      direction: 'in',
      account: 'gift_card_liability',
      amountMinor: transaction.amountMinor,
      currency: transaction.currency,
      booking: booking ? booking._id : transaction.booking,
      description: `Gift card ${giftCard.code} credit restored`,
      createdBy: actor && (actor._id || actor.id),
      metadata: { giftCard: giftCard._id, transaction: transaction._id },
    },
    session
  );

const recordGiftCardVoid = (giftCard, amountMinor, actor, session = null) =>
  createEntry(
    {
      dedupeKey: `gift_card_void:${giftCard._id}:${giftCard.voidedAt ? giftCard.voidedAt.getTime() : Date.now()}`,
      type: 'gift_card_void',
      direction: 'out',
      account: 'gift_card_liability',
      amountMinor,
      currency: giftCard.currency,
      description: `Gift card ${giftCard.code} outstanding balance voided`,
      createdBy: actor && actor.id,
      metadata: { giftCard: giftCard._id },
    },
    session
  );

const summarize = async (filter = {}, session = null) => {
  let aggregate = LedgerEntry.aggregate([
    { $match: filter },
    {
      $group: {
        _id: { currency: '$currency', type: '$type', direction: '$direction' },
        totalMinor: { $sum: '$amountMinor' },
      },
    },
    { $sort: { '_id.currency': 1 } },
  ]);
  if (session) aggregate = aggregate.session(session);
  const rows = await aggregate;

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
        providerFeesMinor: 0,
        netMinor: 0,
      });
    }
    const totals = byCurrency.get(currency);
    if (type === 'charge') totals.chargesMinor += row.totalMinor;
    if (type === 'refund') totals.refundsMinor += row.totalMinor;
    if (type === 'payout') totals.payoutsMinor += row.totalMinor;
    if (type === 'adjustment' && direction === 'in') totals.adjustmentsInMinor += row.totalMinor;
    if (type === 'adjustment' && direction === 'out') totals.adjustmentsOutMinor += row.totalMinor;
    if (type === 'provider_fee' && direction === 'out') totals.providerFeesMinor += row.totalMinor;
    totals.netMinor =
      totals.chargesMinor +
      totals.adjustmentsInMinor -
      totals.refundsMinor -
      totals.payoutsMinor -
      totals.adjustmentsOutMinor -
      totals.providerFeesMinor;
  });

  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
};

const getBalance = async (currency) => {
  const totals = await summarize({ currency });
  return totals.length ? totals[0].netMinor : 0;
};

const providerFeeDedupeKey = (group) => `provider_fee:${group.provider}:${group.type}:${group.providerTransactionId}`;

/**
 * Post imported provider fees once per provider transaction. Settlement reports
 * can be re-imported, so the dedupe key is independent of report/row id.
 */
const postProviderFees = async ({ actor = null } = {}) => {
  const groups = await SettlementEntry.aggregate([
    { $match: { feeMinor: { $gt: 0 } } },
    { $sort: { occurredAt: 1, _id: 1 } },
    {
      $group: {
        _id: { provider: '$provider', type: '$type', providerTransactionId: '$providerTransactionId' },
        feeMinor: { $max: '$feeMinor' },
        currency: { $first: '$currency' },
        entry: { $first: '$$ROOT' },
      },
    },
  ]);
  const keys = groups.map((group) => providerFeeDedupeKey(group._id));
  const existing = await LedgerEntry.find({ dedupeKey: { $in: keys } })
    .select('dedupeKey amountMinor currency')
    .lean();
  const existingByKey = new Map(existing.map((entry) => [entry.dedupeKey, entry]));
  let created = 0;
  let errors = 0;
  let mismatched = 0;

  await Promise.all(
    groups.map(async (group) => {
      const identity = group._id;
      const dedupeKey = providerFeeDedupeKey(identity);
      const current = existingByKey.get(dedupeKey);
      if (current) {
        if (current.amountMinor !== group.feeMinor || current.currency !== group.currency) mismatched += 1;
        return;
      }
      try {
        await createEntry({
          dedupeKey,
          type: 'provider_fee',
          direction: 'out',
          account: 'platform_cash',
          amountMinor: group.feeMinor,
          currency: group.currency,
          description: `Provider ${identity.provider} fee (${identity.type} ${identity.providerTransactionId})`,
          createdBy: actor && (actor.id || actor._id),
          metadata: {
            provider: identity.provider,
            providerTransactionId: identity.providerTransactionId,
            providerTransactionType: identity.type,
            settlementEntry: group.entry._id,
            settlementReport: group.entry.report,
          },
        });
        created += 1;
      } catch (error) {
        errors += 1;
      }
    })
  );

  return {
    checked: groups.length,
    created,
    existing: groups.length - created - errors,
    mismatched,
    errors,
    failed: errors + mismatched,
    stale: mismatched + errors,
  };
};

const getPayoutAvailability = async (currency, { session = null, excludePayoutId = null } = {}) => {
  const totals = await summarize({ currency }, session);
  const ledgerNetMinor = totals.length ? totals[0].netMinor : 0;

  // Gift-card purchase cash is real cash, but it is not operating revenue until
  // the stored-value liability is redeemed or extinguished. Reversal cash is
  // returned to the purchaser and must not remain available for payout.
  const giftCashMatch = {
    currency,
    $or: [{ type: 'gift_card_purchase' }, { type: 'gift_card_reversal', direction: 'out', account: 'platform_cash' }],
  };
  let giftCashAggregate = LedgerEntry.aggregate([
    { $match: giftCashMatch },
    { $group: { _id: { type: '$type', direction: '$direction' }, totalMinor: { $sum: '$amountMinor' } } },
  ]);
  if (session) giftCashAggregate = giftCashAggregate.session(session);
  const giftCashRows = await giftCashAggregate;
  const giftCardCashMinor = giftCashRows.reduce(
    (sum, row) => sum + (row._id.direction === 'in' ? row.totalMinor : -row.totalMinor),
    0
  );

  const now = new Date();
  let giftLiabilityAggregate = GiftCard.aggregate([
    {
      $match: {
        currency,
        status: 'active',
        balanceMinor: { $gt: 0 },
        $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
      },
    },
    { $group: { _id: null, totalMinor: { $sum: '$balanceMinor' } } },
  ]);
  if (session) giftLiabilityAggregate = giftLiabilityAggregate.session(session);
  const giftLiabilityRows = await giftLiabilityAggregate;
  const giftCardLiabilityMinor = giftLiabilityRows.length ? giftLiabilityRows[0].totalMinor : 0;

  // FIN-5 will post provider fees to the ledger. Until then, imported settlement
  // reports are the authoritative fee source. Group by provider transaction so
  // repeated report imports do not deduct the same fee more than once.
  let feeAggregate = SettlementEntry.aggregate([
    { $match: { currency, feeMinor: { $gt: 0 } } },
    {
      $group: {
        _id: { provider: '$provider', type: '$type', providerTransactionId: '$providerTransactionId' },
        feeMinor: { $max: '$feeMinor' },
      },
    },
    { $group: { _id: null, totalMinor: { $sum: '$feeMinor' } } },
  ]);
  if (session) feeAggregate = feeAggregate.session(session);
  const feeRows = await feeAggregate;
  const importedFeesMinor = feeRows.length ? feeRows[0].totalMinor : 0;
  const postedProviderFeesMinor = totals.length ? totals[0].providerFeesMinor || 0 : 0;
  const unpostedProviderFeesMinor = Math.max(0, importedFeesMinor - postedProviderFeesMinor);
  const providerFeesMinor = postedProviderFeesMinor + unpostedProviderFeesMinor;

  // Pending/unknown refunds have no ledger entry yet but are committed
  // obligations. Once completed, the reservation disappears and the refund
  // ledger entry is counted in ledgerNetMinor.
  let refundAggregate = Refund.aggregate([
    { $match: { currency, status: { $in: ['pending', 'requires_reconciliation'] } } },
    { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } },
  ]);
  if (session) refundAggregate = refundAggregate.session(session);
  const refundRows = await refundAggregate;
  const pendingRefundsMinor = refundRows.length ? refundRows[0].totalMinor : 0;

  // A dispute is held from the moment it opens. Once funds are withdrawn, its
  // ledger debit is already in ledgerNetMinor, so only pre-withdrawal holds are
  // subtracted here to avoid counting the same amount twice.
  let disputeAggregate = PaymentDispute.aggregate([
    {
      $match: {
        currency,
        status: 'open',
        $or: [{ fundsWithdrawnAt: null }, { fundsWithdrawnAt: { $exists: false } }],
      },
    },
    { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } },
  ]);
  if (session) disputeAggregate = disputeAggregate.session(session);
  const disputeRows = await disputeAggregate;
  const disputeHoldMinor = disputeRows.length ? disputeRows[0].totalMinor : 0;

  const payoutMatch = { currency, status: { $in: ['pending', 'processing'] } };
  if (excludePayoutId) {
    const id = mongoose.Types.ObjectId.isValid(excludePayoutId)
      ? new mongoose.Types.ObjectId(excludePayoutId)
      : excludePayoutId;
    payoutMatch._id = { $ne: id };
  }
  let payoutAggregate = Payout.aggregate([
    { $match: payoutMatch },
    { $group: { _id: null, totalMinor: { $sum: '$amountMinor' } } },
  ]);
  if (session) payoutAggregate = payoutAggregate.session(session);
  const payoutRows = await payoutAggregate;
  const reservedPayoutsMinor = payoutRows.length ? payoutRows[0].totalMinor : 0;

  // Posted provider fees are already in ledgerNetMinor. Only fees from imported
  // settlement reports that have not yet been posted are deducted here, so the
  // same fee is never counted twice.
  const availableMinor =
    ledgerNetMinor +
    giftCardCashMinor -
    giftCardLiabilityMinor -
    unpostedProviderFeesMinor -
    pendingRefundsMinor -
    disputeHoldMinor -
    reservedPayoutsMinor;

  return {
    currency,
    ledgerNetMinor,
    giftCardCashMinor,
    giftCardLiabilityMinor,
    providerFeesMinor,
    postedProviderFeesMinor,
    unpostedProviderFeesMinor,
    pendingRefundsMinor,
    disputeHoldMinor,
    reservedPayoutsMinor,
    availableMinor,
  };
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
  recordGiftCardRefund,
  recordGiftCardVoid,
  summarize,
  getBalance,
  postProviderFees,
  getPayoutAvailability,
  list,
};
