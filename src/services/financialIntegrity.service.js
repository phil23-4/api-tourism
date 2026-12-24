/* eslint-disable no-await-in-loop, no-restricted-syntax */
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
  Payout,
  Refund,
} = require('../models');
const ledgerService = require('./ledger.service');

const REPORT_VERSION = 1;
const SUCCESS_PAYMENT_STATUSES = ['succeeded', 'partially_refunded', 'refunded'];
const CURRENCIES = ['USD', 'ZiG'];

const sameId = (left, right) => String(left == null ? '' : left) === String(right == null ? '' : right);

const listIssues = ({ checked, issueCount, issues, limit }) => ({
  ok: issueCount === 0,
  checked,
  issueCount,
  issues: issues.slice(0, limit),
});

const paymentTotalsCheck = async ({ currency, limit }) => {
  const filter = { status: { $in: SUCCESS_PAYMENT_STATUSES } };
  if (currency) filter.currency = currency;
  const payments = await Payment.find(filter)
    .select(
      'reference status amountMinor receivedAmountMinor capturedAmountMinor refundedAmountMinor reservedRefundMinor currency'
    )
    .lean();
  const refundGroups = await Refund.aggregate([
    { $match: { status: { $in: ['succeeded', 'pending', 'requires_reconciliation'] } } },
    { $group: { _id: { payment: '$payment', status: '$status' }, totalMinor: { $sum: '$amountMinor' } } },
  ]);
  const refundTotals = new Map(refundGroups.map((group) => [`${group._id.payment}:${group._id.status}`, group.totalMinor]));
  const issues = [];

  for (const payment of payments) {
    const paymentId = String(payment._id);
    const received = typeof payment.receivedAmountMinor === 'number' ? payment.receivedAmountMinor : payment.amountMinor;
    const refunded = refundTotals.get(`${paymentId}:succeeded`) || 0;
    const reserved =
      (refundTotals.get(`${paymentId}:pending`) || 0) + (refundTotals.get(`${paymentId}:requires_reconciliation`) || 0);
    const actualRefunded = payment.refundedAmountMinor || 0;
    const actualReserved = payment.reservedRefundMinor || 0;
    let expectedStatus = 'succeeded';
    if (refunded >= received) expectedStatus = 'refunded';
    else if (refunded > 0) expectedStatus = 'partially_refunded';

    if (received !== payment.amountMinor) {
      issues.push({
        code: 'payment_received_total',
        reason: 'received_amount_mismatch',
        resourceType: 'payment',
        resourceId: paymentId,
        reference: payment.reference,
        expected: payment.amountMinor,
        actual: received,
      });
    }
    if (payment.capturedAmountMinor != null && payment.capturedAmountMinor !== received) {
      issues.push({
        code: 'payment_received_total',
        reason: 'captured_amount_mismatch',
        resourceType: 'payment',
        resourceId: paymentId,
        reference: payment.reference,
        expected: received,
        actual: payment.capturedAmountMinor,
      });
    }
    if (actualRefunded !== refunded) {
      issues.push({
        code: 'payment_refund_total',
        reason: 'refunded_amount_mismatch',
        resourceType: 'payment',
        resourceId: paymentId,
        reference: payment.reference,
        expected: refunded,
        actual: actualRefunded,
      });
    }
    if (actualReserved !== reserved) {
      issues.push({
        code: 'payment_refund_total',
        reason: 'reserved_refund_amount_mismatch',
        resourceType: 'payment',
        resourceId: paymentId,
        reference: payment.reference,
        expected: reserved,
        actual: actualReserved,
      });
    }
    if (payment.status !== expectedStatus) {
      issues.push({
        code: 'payment_refund_total',
        reason: 'payment_status_mismatch',
        resourceType: 'payment',
        resourceId: paymentId,
        reference: payment.reference,
        expected: expectedStatus,
        actual: payment.status,
      });
    }
  }

  return listIssues({ checked: payments.length, issueCount: issues.length, issues, limit });
};

const bookingTotalsCheck = async ({ currency, limit }) => {
  const filter = currency ? { currency } : {};
  const bookings = await Booking.find(filter)
    .select('reference status paymentStatus totalPriceMinor amountDueMinor paidAmountMinor giftCardCreditMinor currency')
    .lean();
  const paymentTotals = await Payment.aggregate([
    { $match: { status: { $in: SUCCESS_PAYMENT_STATUSES } } },
    {
      $group: {
        _id: '$booking',
        totalMinor: { $sum: { $ifNull: ['$receivedAmountMinor', '$amountMinor'] } },
      },
    },
  ]);
  const paymentByBooking = new Map(paymentTotals.map((row) => [String(row._id), row.totalMinor]));
  const giftTotals = await GiftCardTransaction.aggregate([
    { $match: { type: 'redeem' } },
    { $group: { _id: '$booking', totalMinor: { $sum: '$amountMinor' } } },
  ]);
  const giftByBooking = new Map(giftTotals.map((row) => [String(row._id), row.totalMinor]));
  const issues = [];

  for (const booking of bookings) {
    const bookingId = String(booking._id);
    const expectedPaid = paymentByBooking.get(bookingId) || 0;
    const expectedGift = giftByBooking.get(bookingId) || 0;
    const actualGift = booking.giftCardCreditMinor || 0;
    const expectedDue = Math.max(0, booking.totalPriceMinor - actualGift);

    if ((booking.paidAmountMinor || 0) !== expectedPaid) {
      issues.push({
        code: 'booking_paid_total',
        reason: 'paid_amount_mismatch',
        resourceType: 'booking',
        resourceId: bookingId,
        reference: booking.reference,
        expected: expectedPaid,
        actual: booking.paidAmountMinor || 0,
      });
    }
    if (actualGift !== expectedGift) {
      issues.push({
        code: 'booking_gift_card_credit',
        reason: 'gift_card_credit_mismatch',
        resourceType: 'booking',
        resourceId: bookingId,
        reference: booking.reference,
        expected: expectedGift,
        actual: actualGift,
      });
    }
    if (booking.amountDueMinor !== expectedDue) {
      issues.push({
        code: 'booking_due_total',
        reason: 'amount_due_mismatch',
        resourceType: 'booking',
        resourceId: bookingId,
        reference: booking.reference,
        expected: expectedDue,
        actual: booking.amountDueMinor,
      });
    }
    if (actualGift > booking.totalPriceMinor) {
      issues.push({
        code: 'booking_gift_card_credit',
        reason: 'gift_card_credit_exceeds_booking_total',
        resourceType: 'booking',
        resourceId: bookingId,
        reference: booking.reference,
        expected: booking.totalPriceMinor,
        actual: actualGift,
      });
    }
  }

  return listIssues({ checked: bookings.length, issueCount: issues.length, issues, limit });
};

const giftCardIntegrityCheck = async ({ currency, limit }) => {
  const filter = currency ? { currency } : {};
  const cards = await GiftCard.find(filter)
    .select('code initialAmountMinor balanceMinor currency status reversalIds')
    .lean();
  const transactionGroups = await GiftCardTransaction.aggregate([
    {
      $group: {
        _id: '$giftCard',
        issued: { $sum: { $cond: [{ $eq: ['$type', 'issue'] }, '$amountMinor', 0] } },
        redeemed: { $sum: { $cond: [{ $eq: ['$type', 'redeem'] }, '$amountMinor', 0] } },
        refunded: { $sum: { $cond: [{ $eq: ['$type', 'refund'] }, '$amountMinor', 0] } },
        voided: { $sum: { $cond: [{ $eq: ['$type', 'void'] }, '$amountMinor', 0] } },
        adjusted: { $sum: { $cond: [{ $eq: ['$type', 'adjustment'] }, '$amountMinor', 0] } },
      },
    },
  ]);
  const transactionByCard = new Map(transactionGroups.map((row) => [String(row._id), row]));
  const reversalGroups = await GiftCardOrderReversal.aggregate([
    { $group: { _id: '$giftCard', appliedMinor: { $sum: '$appliedMinor' } } },
  ]);
  const reversalByCard = new Map(reversalGroups.map((row) => [String(row._id), row.appliedMinor]));
  const issues = [];

  for (const card of cards) {
    const cardId = String(card._id);
    const transactions = transactionByCard.get(cardId) || {
      issued: 0,
      redeemed: 0,
      refunded: 0,
      voided: 0,
      adjusted: 0,
    };
    const reversalMinor = reversalByCard.get(cardId) || 0;
    const expectedBalance =
      transactions.issued +
      transactions.refunded +
      transactions.adjusted -
      transactions.redeemed -
      transactions.voided -
      reversalMinor;

    if (transactions.issued !== card.initialAmountMinor) {
      issues.push({
        code: 'gift_card_transaction',
        reason: 'issue_total_mismatch',
        resourceType: 'gift_card',
        resourceId: cardId,
        reference: card.code,
        expected: card.initialAmountMinor,
        actual: transactions.issued,
      });
    }
    if (expectedBalance !== card.balanceMinor) {
      issues.push({
        code: 'gift_card_balance',
        reason: 'balance_mismatch',
        resourceType: 'gift_card',
        resourceId: cardId,
        reference: card.code,
        expected: expectedBalance,
        actual: card.balanceMinor,
      });
    }
    if (card.status === 'void' && card.balanceMinor !== 0) {
      issues.push({
        code: 'gift_card_balance',
        reason: 'void_card_has_balance',
        resourceType: 'gift_card',
        resourceId: cardId,
        reference: card.code,
        expected: 0,
        actual: card.balanceMinor,
      });
    }
    if (card.status === 'depleted' && card.balanceMinor !== 0) {
      issues.push({
        code: 'gift_card_balance',
        reason: 'depleted_card_has_balance',
        resourceType: 'gift_card',
        resourceId: cardId,
        reference: card.code,
        expected: 0,
        actual: card.balanceMinor,
      });
    }
  }

  return listIssues({ checked: cards.length, issueCount: issues.length, issues, limit });
};

const invoiceIntegrityCheck = async ({ currency, limit }) => {
  const filter = currency ? { currency } : {};
  const invoices = await Invoice.find(filter)
    .select(
      'invoiceNumber status subtotalMinor discountMinor totalMinor amountPaidMinor creditedMinor balanceMinor currency'
    )
    .lean();
  const creditGroups = await CreditNote.aggregate([
    { $match: { status: 'issued' } },
    { $group: { _id: '$invoice', totalMinor: { $sum: '$amountMinor' }, count: { $sum: 1 } } },
  ]);
  const creditByInvoice = new Map(creditGroups.map((row) => [String(row._id), row]));
  const issues = [];

  for (const invoice of invoices) {
    const invoiceId = String(invoice._id);
    const credits = creditByInvoice.get(invoiceId) || { totalMinor: 0, count: 0 };
    const expectedBalance = Math.max(0, invoice.totalMinor - (invoice.amountPaidMinor || 0) - (invoice.creditedMinor || 0));

    if (invoice.subtotalMinor - invoice.discountMinor !== invoice.totalMinor) {
      issues.push({
        code: 'invoice_total',
        reason: 'total_mismatch',
        resourceType: 'invoice',
        resourceId: invoiceId,
        reference: invoice.invoiceNumber,
        expected: invoice.subtotalMinor - invoice.discountMinor,
        actual: invoice.totalMinor,
      });
    }
    if ((invoice.creditedMinor || 0) !== credits.totalMinor) {
      issues.push({
        code: 'invoice_credit_notes',
        reason: 'credited_total_mismatch',
        resourceType: 'invoice',
        resourceId: invoiceId,
        reference: invoice.invoiceNumber,
        expected: credits.totalMinor,
        actual: invoice.creditedMinor || 0,
      });
    }
    if (credits.totalMinor > invoice.totalMinor) {
      issues.push({
        code: 'invoice_credit_notes',
        reason: 'credit_notes_exceed_invoice_total',
        resourceType: 'invoice',
        resourceId: invoiceId,
        reference: invoice.invoiceNumber,
        expected: invoice.totalMinor,
        actual: credits.totalMinor,
      });
    }
    if (invoice.balanceMinor !== expectedBalance) {
      issues.push({
        code: 'invoice_balance',
        reason: 'balance_mismatch',
        resourceType: 'invoice',
        resourceId: invoiceId,
        reference: invoice.invoiceNumber,
        expected: expectedBalance,
        actual: invoice.balanceMinor,
      });
    }
    if ((invoice.amountPaidMinor || 0) < 0 || (invoice.amountPaidMinor || 0) > invoice.totalMinor) {
      issues.push({
        code: 'invoice_total',
        reason: 'paid_amount_out_of_range',
        resourceType: 'invoice',
        resourceId: invoiceId,
        reference: invoice.invoiceNumber,
        expected: `0..${invoice.totalMinor}`,
        actual: invoice.amountPaidMinor || 0,
      });
    }
    if (invoice.status === 'void' && ((invoice.amountPaidMinor || 0) > 0 || (invoice.creditedMinor || 0) > 0)) {
      issues.push({
        code: 'invoice_status',
        reason: 'void_invoice_has_payments_or_credits',
        resourceType: 'invoice',
        resourceId: invoiceId,
        reference: invoice.invoiceNumber,
      });
    }
  }

  return listIssues({ checked: invoices.length, issueCount: issues.length, issues, limit });
};

const aggregateIssues = async (Model, pipeline, limit) => {
  const [facet] = await Model.aggregate([
    ...pipeline,
    {
      $facet: {
        checked: [{ $count: 'value' }],
        issueCount: [{ $match: { hasIssue: true } }, { $count: 'value' }],
        samples: [{ $match: { hasIssue: true } }, { $limit: limit }],
      },
    },
  ]);
  return {
    checked: facet.checked.length ? facet.checked[0].value : 0,
    issueCount: facet.issueCount.length ? facet.issueCount[0].value : 0,
    samples: facet.samples,
  };
};

const ledgerReason = (row, checks) => {
  if (row.ledgerCount === 0) return 'missing_ledger_entry';
  if (row.ledgerCount > 1) return 'duplicate_ledger_entry';
  if (row.ledgerEntry.dedupeKey !== row.expectedKey) return 'dedupe_key_mismatch';
  if (row.ledgerEntry.type !== checks.type) return 'ledger_type_mismatch';
  if (row.ledgerEntry.amountMinor !== checks.amountMinor) return 'ledger_amount_mismatch';
  if (row.ledgerEntry.currency !== checks.currency) return 'ledger_currency_mismatch';
  if (checks.payment !== undefined && !sameId(row.ledgerEntry.payment, checks.payment)) return 'ledger_payment_mismatch';
  if (checks.booking !== undefined && !sameId(row.ledgerEntry.booking, checks.booking)) return 'ledger_booking_mismatch';
  if (checks.refund !== undefined && !sameId(row.ledgerEntry.refund, checks.refund)) return 'ledger_refund_mismatch';
  if (checks.payout !== undefined && !sameId(row.ledgerEntry.payout, checks.payout)) return 'ledger_payout_mismatch';
  return 'ledger_record_mismatch';
};

const ledgerIssue = (row, checks) => ({
  code: checks.code,
  reason: ledgerReason(row, checks),
  resourceType: checks.resourceType,
  resourceId: String(row._id),
  reference: row.reference || row.invoiceNumber || row.code || null,
  expectedKey: row.expectedKey,
  ledgerCount: row.ledgerCount,
});

const findPaymentChargeLedgerIssues = async ({ currency = null, limit = 100 } = {}) => {
  const match = { status: { $in: SUCCESS_PAYMENT_STATUSES } };
  if (currency) match.currency = currency;
  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: LedgerEntry.collection.name,
        let: { paymentId: '$_id', expectedKey: { $concat: ['charge:', { $toString: '$_id' }] } },
        pipeline: [
          {
            $match: {
              $expr: {
                $or: [
                  { $and: [{ $eq: ['$type', 'charge'] }, { $eq: ['$payment', '$$paymentId'] }] },
                  { $eq: ['$dedupeKey', '$$expectedKey'] },
                ],
              },
            },
          },
          { $project: { dedupeKey: 1, type: 1, amountMinor: 1, currency: 1, booking: 1, payment: 1 } },
        ],
        as: 'ledger',
      },
    },
    {
      $addFields: {
        expectedKey: { $concat: ['charge:', { $toString: '$_id' }] },
        expectedReceived: { $ifNull: ['$receivedAmountMinor', '$amountMinor'] },
      },
    },
    {
      $addFields: {
        ledgerCount: { $size: '$ledger' },
        ledgerEntry: { $arrayElemAt: ['$ledger', 0] },
      },
    },
    {
      $addFields: {
        hasIssue: {
          $expr: {
            $or: [
              { $ne: ['$ledgerCount', 1] },
              { $ne: ['$ledgerEntry.dedupeKey', '$expectedKey'] },
              { $ne: ['$ledgerEntry.type', 'charge'] },
              { $ne: ['$ledgerEntry.amountMinor', '$expectedReceived'] },
              { $ne: ['$ledgerEntry.currency', '$currency'] },
              { $ne: ['$ledgerEntry.payment', '$_id'] },
              { $ne: ['$ledgerEntry.booking', '$booking'] },
            ],
          },
        },
      },
    },
  ];
  const result = await aggregateIssues(Payment, pipeline, limit);
  const issues = result.samples.map((row) =>
    ledgerIssue(row, {
      code: 'payment_charge_ledger',
      resourceType: 'payment',
      type: 'charge',
      amountMinor: row.expectedReceived,
      currency: row.currency,
      payment: row._id,
      booking: row.booking,
    })
  );
  return listIssues({ checked: result.checked, issueCount: result.issueCount, issues, limit });
};

const findRefundLedgerIssues = async ({ currency = null, limit = 100 } = {}) => {
  const match = { status: 'succeeded' };
  if (currency) match.currency = currency;
  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: LedgerEntry.collection.name,
        let: { refundId: '$_id', expectedKey: { $concat: ['refund:', { $toString: '$_id' }] } },
        pipeline: [
          {
            $match: {
              $expr: {
                $or: [
                  { $and: [{ $eq: ['$type', 'refund'] }, { $eq: ['$refund', '$$refundId'] }] },
                  { $eq: ['$dedupeKey', '$$expectedKey'] },
                ],
              },
            },
          },
          {
            $project: {
              dedupeKey: 1,
              type: 1,
              amountMinor: 1,
              currency: 1,
              booking: 1,
              payment: 1,
              refund: 1,
            },
          },
        ],
        as: 'ledger',
      },
    },
    { $addFields: { expectedKey: { $concat: ['refund:', { $toString: '$_id' }] }, ledgerCount: { $size: '$ledger' } } },
    { $addFields: { ledgerEntry: { $arrayElemAt: ['$ledger', 0] } } },
    {
      $addFields: {
        hasIssue: {
          $expr: {
            $or: [
              { $ne: ['$ledgerCount', 1] },
              { $ne: ['$ledgerEntry.dedupeKey', '$expectedKey'] },
              { $ne: ['$ledgerEntry.type', 'refund'] },
              { $ne: ['$ledgerEntry.amountMinor', '$amountMinor'] },
              { $ne: ['$ledgerEntry.currency', '$currency'] },
              { $ne: ['$ledgerEntry.payment', '$payment'] },
              { $ne: ['$ledgerEntry.booking', '$booking'] },
              { $ne: ['$ledgerEntry.refund', '$_id'] },
            ],
          },
        },
      },
    },
  ];
  const result = await aggregateIssues(Refund, pipeline, limit);
  const issues = result.samples.map((row) =>
    ledgerIssue(row, {
      code: 'refund_ledger',
      resourceType: 'refund',
      type: 'refund',
      amountMinor: row.amountMinor,
      currency: row.currency,
      payment: row.payment,
      booking: row.booking,
      refund: row._id,
    })
  );
  return listIssues({ checked: result.checked, issueCount: result.issueCount, issues, limit });
};

const findPayoutLedgerIssues = async ({ currency = null, limit = 100 } = {}) => {
  const match = {
    $or: [{ status: { $in: ['paid', 'partially_reversed'] } }, { status: 'failed', processedAt: { $ne: null } }],
  };
  if (currency) match.currency = currency;
  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: LedgerEntry.collection.name,
        let: { payoutId: '$_id', expectedKey: { $concat: ['payout:', { $toString: '$_id' }] } },
        pipeline: [
          {
            $match: {
              $expr: {
                $or: [
                  { $and: [{ $eq: ['$type', 'payout'] }, { $eq: ['$payout', '$$payoutId'] }] },
                  { $eq: ['$dedupeKey', '$$expectedKey'] },
                ],
              },
            },
          },
          { $project: { dedupeKey: 1, type: 1, amountMinor: 1, currency: 1, booking: 1, payout: 1 } },
        ],
        as: 'ledger',
      },
    },
    { $addFields: { expectedKey: { $concat: ['payout:', { $toString: '$_id' }] }, ledgerCount: { $size: '$ledger' } } },
    { $addFields: { ledgerEntry: { $arrayElemAt: ['$ledger', 0] } } },
    {
      $addFields: {
        hasIssue: {
          $expr: {
            $or: [
              { $ne: ['$ledgerCount', 1] },
              { $ne: ['$ledgerEntry.dedupeKey', '$expectedKey'] },
              { $ne: ['$ledgerEntry.type', 'payout'] },
              { $ne: ['$ledgerEntry.amountMinor', '$amountMinor'] },
              { $ne: ['$ledgerEntry.currency', '$currency'] },
              { $ne: ['$ledgerEntry.booking', '$booking'] },
              { $ne: ['$ledgerEntry.payout', '$_id'] },
            ],
          },
        },
      },
    },
  ];
  const result = await aggregateIssues(Payout, pipeline, limit);
  const issues = result.samples.map((row) =>
    ledgerIssue(row, {
      code: 'payout_ledger',
      resourceType: 'payout',
      type: 'payout',
      amountMinor: row.amountMinor,
      currency: row.currency,
      booking: row.booking,
      payout: row._id,
    })
  );
  return listIssues({ checked: result.checked, issueCount: result.issueCount, issues, limit });
};

const findGiftCardPurchaseLedgerIssues = async ({ currency = null, limit = 100 } = {}) => {
  const match = { status: { $in: ['paid', 'fulfilled', 'reversed'] } };
  if (currency) match.currency = currency;
  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: LedgerEntry.collection.name,
        let: { expectedKey: { $concat: ['gift_card_purchase:', { $toString: '$_id' }] } },
        pipeline: [{ $match: { $expr: { $eq: ['$dedupeKey', '$$expectedKey'] } } }],
        as: 'ledger',
      },
    },
    {
      $addFields: {
        expectedKey: { $concat: ['gift_card_purchase:', { $toString: '$_id' }] },
        ledgerCount: { $size: '$ledger' },
      },
    },
    { $addFields: { ledgerEntry: { $arrayElemAt: ['$ledger', 0] } } },
    {
      $addFields: {
        hasIssue: {
          $expr: {
            $or: [
              { $ne: ['$ledgerCount', 1] },
              { $ne: ['$ledgerEntry.dedupeKey', '$expectedKey'] },
              { $ne: ['$ledgerEntry.type', 'gift_card_purchase'] },
              { $ne: ['$ledgerEntry.amountMinor', '$amountMinor'] },
              { $ne: ['$ledgerEntry.currency', '$currency'] },
            ],
          },
        },
      },
    },
  ];
  const result = await aggregateIssues(GiftCardOrder, pipeline, limit);
  const issues = result.samples.map((row) =>
    ledgerIssue(row, {
      code: 'gift_card_purchase_ledger',
      resourceType: 'gift_card_order',
      type: 'gift_card_purchase',
      amountMinor: row.amountMinor,
      currency: row.currency,
    })
  );
  return listIssues({ checked: result.checked, issueCount: result.issueCount, issues, limit });
};

const findGiftCardTransactionLedgerIssues = async ({ currency = null, limit = 100 } = {}) => {
  const match = { type: { $in: ['redeem', 'refund'] } };
  if (currency) match.currency = currency;
  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: LedgerEntry.collection.name,
        let: {
          expectedKey: {
            $concat: [
              { $cond: [{ $eq: ['$type', 'redeem'] }, 'gift_card_redeem:', 'gift_card_refund:'] },
              { $toString: '$_id' },
            ],
          },
        },
        pipeline: [{ $match: { $expr: { $eq: ['$dedupeKey', '$$expectedKey'] } } }],
        as: 'ledger',
      },
    },
    {
      $addFields: {
        expectedKey: {
          $concat: [
            { $cond: [{ $eq: ['$type', 'redeem'] }, 'gift_card_redeem:', 'gift_card_refund:'] },
            { $toString: '$_id' },
          ],
        },
        ledgerCount: { $size: '$ledger' },
      },
    },
    { $addFields: { ledgerEntry: { $arrayElemAt: ['$ledger', 0] } } },
    {
      $addFields: {
        hasIssue: {
          $expr: {
            $or: [
              { $ne: ['$ledgerCount', 1] },
              { $ne: ['$ledgerEntry.dedupeKey', '$expectedKey'] },
              {
                $ne: [
                  '$ledgerEntry.type',
                  { $cond: [{ $eq: ['$type', 'redeem'] }, 'gift_card_redeem', 'gift_card_refund'] },
                ],
              },
              { $ne: ['$ledgerEntry.amountMinor', '$amountMinor'] },
              { $ne: ['$ledgerEntry.currency', '$currency'] },
              { $ne: ['$ledgerEntry.booking', '$booking'] },
            ],
          },
        },
      },
    },
  ];
  const result = await aggregateIssues(GiftCardTransaction, pipeline, limit);
  const issues = result.samples.map((row) => {
    const common = {
      code: row.type === 'redeem' ? 'gift_card_redeem_ledger' : 'gift_card_refund_ledger',
      resourceType: 'gift_card_transaction',
      type: row.type === 'redeem' ? 'gift_card_redeem' : 'gift_card_refund',
      amountMinor: row.amountMinor,
      currency: row.currency,
      booking: row.booking,
    };
    return ledgerIssue(row, common);
  });
  return listIssues({ checked: result.checked, issueCount: result.issueCount, issues, limit });
};

const findGiftCardIssueLedgerIssues = async ({ currency = null, limit = 100 } = {}) => {
  const match = {};
  if (currency) match.currency = currency;
  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: LedgerEntry.collection.name,
        let: { expectedKey: { $concat: ['gift_card_issue:', { $toString: '$_id' }] } },
        pipeline: [{ $match: { $expr: { $eq: ['$dedupeKey', '$$expectedKey'] } } }],
        as: 'ledger',
      },
    },
    {
      $addFields: {
        expectedKey: { $concat: ['gift_card_issue:', { $toString: '$_id' }] },
        ledgerCount: { $size: '$ledger' },
      },
    },
    { $addFields: { ledgerEntry: { $arrayElemAt: ['$ledger', 0] } } },
    {
      $addFields: {
        hasIssue: {
          $expr: {
            $or: [
              { $ne: ['$ledgerCount', 1] },
              { $ne: ['$ledgerEntry.dedupeKey', '$expectedKey'] },
              { $ne: ['$ledgerEntry.type', 'gift_card_issue'] },
              { $ne: ['$ledgerEntry.amountMinor', '$initialAmountMinor'] },
              { $ne: ['$ledgerEntry.currency', '$currency'] },
            ],
          },
        },
      },
    },
  ];
  const result = await aggregateIssues(GiftCard, pipeline, limit);
  const issues = result.samples.map((row) =>
    ledgerIssue(row, {
      code: 'gift_card_issue_ledger',
      resourceType: 'gift_card',
      type: 'gift_card_issue',
      amountMinor: row.initialAmountMinor,
      currency: row.currency,
    })
  );
  return listIssues({ checked: result.checked, issueCount: result.issueCount, issues, limit });
};

const findDuplicateLedgerKeys = async (limit = 100) => {
  const [facet] = await LedgerEntry.aggregate([
    { $group: { _id: '$dedupeKey', count: { $sum: 1 }, ids: { $push: '$_id' } } },
    { $match: { count: { $gt: 1 } } },
    {
      $facet: {
        issueCount: [{ $count: 'value' }],
        samples: [{ $limit: limit }],
      },
    },
  ]);
  const issues = facet.samples.map((row) => ({
    code: 'ledger_dedupe_key',
    reason: 'duplicate_dedupe_key',
    resourceType: 'ledger_entry',
    resourceId: String(row._id),
    dedupeKey: row._id,
    count: row.count,
  }));
  return listIssues({
    checked: issues.length,
    issueCount: facet.issueCount.length ? facet.issueCount[0].value : 0,
    issues,
    limit,
  });
};

const ledgerKeysCheck = async ({ currency, limit, availability }) => {
  const checks = [
    await findPaymentChargeLedgerIssues({ currency, limit }),
    await findRefundLedgerIssues({ currency, limit }),
    await findPayoutLedgerIssues({ currency, limit }),
    await findGiftCardPurchaseLedgerIssues({ currency, limit }),
    await findGiftCardIssueLedgerIssues({ currency, limit }),
    await findGiftCardTransactionLedgerIssues({ currency, limit }),
    await findDuplicateLedgerKeys(limit),
  ];
  const issues = checks.flatMap((check) => check.issues);

  for (const entry of availability) {
    if (entry.unpostedProviderFeesMinor > 0) {
      issues.push({
        code: 'provider_fee_ledger',
        reason: 'unposted_provider_fees',
        resourceType: 'ledger_entry',
        currency: entry.currency,
        expected: 0,
        actual: entry.unpostedProviderFeesMinor,
      });
    }
  }

  return listIssues({
    checked: checks.reduce((sum, check) => sum + check.checked, 0),
    issueCount:
      checks.reduce((sum, check) => sum + check.issueCount, 0) +
      availability.filter((entry) => entry.unpostedProviderFeesMinor > 0).length,
    issues,
    limit,
  });
};

const payoutAvailabilityCheck = async ({ currency, limit }) => {
  const currencies = currency ? [currency] : CURRENCIES;
  const breakdown = [];
  const issues = [];
  for (const code of currencies) {
    const availability = await ledgerService.getPayoutAvailability(code);
    breakdown.push(availability);
    if (availability.availableMinor < 0) {
      issues.push({
        code: 'payout_availability',
        reason: 'negative_available_minor',
        resourceType: 'ledger',
        currency: code,
        expected: '>= 0',
        actual: availability.availableMinor,
        breakdown: availability,
      });
    }
  }
  return { ...listIssues({ checked: currencies.length, issueCount: issues.length, issues, limit }), breakdown };
};

const normalizeReportCurrency = (currency) => {
  if (currency === null || currency === undefined || currency === '') return null;
  if (currency === 'USD') return 'USD';
  if (currency === 'ZiG') return 'ZiG';
  throw new Error('currency must be USD or ZiG');
};

const runFinancialIntegrityReport = async ({ currency = null, limit = 100 } = {}) => {
  const normalizedCurrency = normalizeReportCurrency(currency);
  const options = { currency: normalizedCurrency, limit };
  const availability = await payoutAvailabilityCheck(options);
  const checks = {
    paymentTotals: await paymentTotalsCheck(options),
    bookingTotals: await bookingTotalsCheck(options),
    giftCardIntegrity: await giftCardIntegrityCheck(options),
    invoiceIntegrity: await invoiceIntegrityCheck(options),
    ledgerKeys: await ledgerKeysCheck({ ...options, availability: availability.breakdown }),
    payoutAvailability: availability,
  };
  const failedChecks = Object.values(checks).filter((check) => !check.ok);
  const issueCount = Object.values(checks).reduce((sum, check) => sum + check.issueCount, 0);
  const checked = Object.values(checks).reduce((sum, check) => sum + check.checked, 0);

  return {
    version: REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    currency: normalizedCurrency,
    ok: failedChecks.length === 0,
    summary: {
      checksRun: Object.keys(checks).length,
      failedChecks: failedChecks.length,
      issueCount,
      checked,
    },
    checks,
  };
};

module.exports = {
  runFinancialIntegrityReport,
  findPaymentChargeLedgerIssues,
  findRefundLedgerIssues,
  findPayoutLedgerIssues,
  findGiftCardPurchaseLedgerIssues,
  findGiftCardIssueLedgerIssues,
  findGiftCardTransactionLedgerIssues,
  findDuplicateLedgerKeys,
};
