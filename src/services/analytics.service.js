/* eslint-disable no-param-reassign */
const httpStatus = require('http-status');
const { Attraction, Booking, Destination, LedgerEntry, Payment, Payout, Refund, Tour, User } = require('../models');
const ApiError = require('../utils/ApiError');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 3660;
const PAID_PAYMENT_STATUSES = ['succeeded', 'partially_refunded', 'refunded'];

const invalidRange = (message) => new ApiError(httpStatus.BAD_REQUEST, message, true, '', 'INVALID_ANALYTICS_RANGE');

const resolveRange = ({ from, to } = {}) => {
  const toDate = to ? new Date(to) : new Date();
  const fromDate = from ? new Date(from) : new Date(toDate.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || fromDate >= toDate) {
    throw invalidRange('from must be before to');
  }
  if (toDate.getTime() - fromDate.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    throw invalidRange(`Analytics ranges are limited to ${MAX_RANGE_DAYS} days`);
  }
  return { from: fromDate, to: toDate };
};

const rate = (numerator, denominator) => (denominator ? Math.round((numerator / denominator) * 10000) / 10000 : 0);

const baseRangePayload = (range) => ({ from: range.from, to: range.to });

const revenueOverTime = async ({ from, to, granularity = 'day', currency, timezone = 'UTC' } = {}) => {
  const range = resolveRange({ from, to });
  const match = {
    createdAt: { $gte: range.from, $lt: range.to },
    type: { $in: ['charge', 'refund', 'payout', 'adjustment'] },
  };
  if (currency) match.currency = currency;
  const trunc = { date: '$createdAt', unit: granularity, timezone };
  if (granularity === 'week') trunc.startOfWeek = 'monday';
  const rows = await LedgerEntry.aggregate([
    { $match: match },
    {
      $group: {
        _id: {
          currency: '$currency',
          period: { $dateTrunc: trunc },
          type: '$type',
          direction: '$direction',
        },
        amountMinor: { $sum: '$amountMinor' },
      },
    },
    { $sort: { '_id.currency': 1, '_id.period': 1 } },
  ]);

  const currencies = new Map();
  rows.forEach((row) => {
    const { currency: rowCurrency, period, type, direction } = row._id;
    if (!currencies.has(rowCurrency)) currencies.set(rowCurrency, { currency: rowCurrency, points: new Map() });
    const entry = currencies.get(rowCurrency);
    const periodKey = period.toISOString();
    if (!entry.points.has(periodKey)) {
      entry.points.set(periodKey, {
        period,
        grossMinor: 0,
        refundsMinor: 0,
        adjustmentsInMinor: 0,
        adjustmentsOutMinor: 0,
        payoutsMinor: 0,
      });
    }
    const point = entry.points.get(periodKey);
    if (type === 'charge') point.grossMinor += row.amountMinor;
    if (type === 'refund') point.refundsMinor += row.amountMinor;
    if (type === 'payout') point.payoutsMinor += row.amountMinor;
    if (type === 'adjustment' && direction === 'in') point.adjustmentsInMinor += row.amountMinor;
    if (type === 'adjustment' && direction === 'out') point.adjustmentsOutMinor += row.amountMinor;
  });

  const result = [...currencies.values()]
    .sort((left, right) => left.currency.localeCompare(right.currency))
    .map((entry) => {
      const points = [...entry.points.values()].sort((left, right) => left.period - right.period);
      points.forEach((point) => {
        point.revenueMinor = point.grossMinor + point.adjustmentsInMinor - point.refundsMinor - point.adjustmentsOutMinor;
        point.netCashMinor = point.revenueMinor - point.payoutsMinor;
      });
      const totals = points.reduce(
        (sum, point) => ({
          grossMinor: sum.grossMinor + point.grossMinor,
          refundsMinor: sum.refundsMinor + point.refundsMinor,
          adjustmentsInMinor: sum.adjustmentsInMinor + point.adjustmentsInMinor,
          adjustmentsOutMinor: sum.adjustmentsOutMinor + point.adjustmentsOutMinor,
          payoutsMinor: sum.payoutsMinor + point.payoutsMinor,
          revenueMinor: sum.revenueMinor + point.revenueMinor,
          netCashMinor: sum.netCashMinor + point.netCashMinor,
        }),
        {
          grossMinor: 0,
          refundsMinor: 0,
          adjustmentsInMinor: 0,
          adjustmentsOutMinor: 0,
          payoutsMinor: 0,
          revenueMinor: 0,
          netCashMinor: 0,
        }
      );
      return { currency: entry.currency, points, totals };
    });

  return {
    ...baseRangePayload(range),
    granularity,
    currency: currency || null,
    currencies: result,
  };
};

const emptyLedgerSummary = () => ({
  cash: {
    chargesMinor: 0,
    refundsMinor: 0,
    payoutsMinor: 0,
    adjustmentsInMinor: 0,
    adjustmentsOutMinor: 0,
    providerFeesMinor: 0,
    netOperatingCashMinor: 0,
  },
  promotions: { discountMinor: 0, count: 0 },
  giftCards: {
    purchasesMinor: 0,
    issuedMinor: 0,
    redeemedMinor: 0,
    voidedMinor: 0,
    reversedMinor: 0,
    restoredMinor: 0,
    cashReversalsMinor: 0,
    netLiabilityMovementMinor: 0,
  },
});

const applyLedgerSummaryRow = (totals, row) => {
  const { type, direction, account } = row._id;
  if (type === 'charge') totals.cash.chargesMinor += row.amountMinor;
  if (type === 'refund') totals.cash.refundsMinor += row.amountMinor;
  if (type === 'payout') totals.cash.payoutsMinor += row.amountMinor;
  if (type === 'adjustment' && direction === 'in') totals.cash.adjustmentsInMinor += row.amountMinor;
  if (type === 'adjustment' && direction === 'out') totals.cash.adjustmentsOutMinor += row.amountMinor;
  if (type === 'provider_fee' && direction === 'out') totals.cash.providerFeesMinor += row.amountMinor;
  if (type === 'promo_discount') {
    totals.promotions.discountMinor += row.amountMinor;
    totals.promotions.count += row.count;
  }
  if (type === 'gift_card_purchase') totals.giftCards.purchasesMinor += row.amountMinor;
  if (type === 'gift_card_issue') totals.giftCards.issuedMinor += row.amountMinor;
  if (type === 'gift_card_redeem') totals.giftCards.redeemedMinor += row.amountMinor;
  if (type === 'gift_card_void') totals.giftCards.voidedMinor += row.amountMinor;
  if (type === 'gift_card_refund') totals.giftCards.restoredMinor += row.amountMinor;
  if (type === 'gift_card_reversal' && account === 'gift_card_liability') {
    totals.giftCards.reversedMinor += row.amountMinor;
  }
  if (type === 'gift_card_reversal' && account === 'platform_cash') {
    totals.giftCards.cashReversalsMinor += row.amountMinor;
  }
};

const finalizeLedgerSummary = (totals) => ({
  ...totals,
  cash: {
    ...totals.cash,
    netOperatingCashMinor:
      totals.cash.chargesMinor +
      totals.cash.adjustmentsInMinor -
      totals.cash.refundsMinor -
      totals.cash.payoutsMinor -
      totals.cash.adjustmentsOutMinor -
      totals.cash.providerFeesMinor,
  },
  giftCards: {
    ...totals.giftCards,
    netLiabilityMovementMinor:
      totals.giftCards.issuedMinor +
      totals.giftCards.restoredMinor -
      totals.giftCards.redeemedMinor -
      totals.giftCards.voidedMinor -
      totals.giftCards.reversedMinor,
  },
});

const addLedgerSummaryTotals = (target, source) => {
  target.cash.chargesMinor += source.cash.chargesMinor;
  target.cash.refundsMinor += source.cash.refundsMinor;
  target.cash.payoutsMinor += source.cash.payoutsMinor;
  target.cash.adjustmentsInMinor += source.cash.adjustmentsInMinor;
  target.cash.adjustmentsOutMinor += source.cash.adjustmentsOutMinor;
  target.cash.providerFeesMinor += source.cash.providerFeesMinor;
  target.promotions.discountMinor += source.promotions.discountMinor;
  target.promotions.count += source.promotions.count;
  target.giftCards.purchasesMinor += source.giftCards.purchasesMinor;
  target.giftCards.issuedMinor += source.giftCards.issuedMinor;
  target.giftCards.redeemedMinor += source.giftCards.redeemedMinor;
  target.giftCards.voidedMinor += source.giftCards.voidedMinor;
  target.giftCards.reversedMinor += source.giftCards.reversedMinor;
  target.giftCards.restoredMinor += source.giftCards.restoredMinor;
  target.giftCards.cashReversalsMinor += source.giftCards.cashReversalsMinor;
};

/**
 * Summarize ledger movements without changing the legacy operating-cash
 * definition. Promotions are a non-cash memo and gift-card redemptions are a
 * tender movement rather than new cash or revenue.
 */
const ledgerSummary = async ({ from, to, currency, timezone = 'UTC', granularity = 'day' } = {}) => {
  const range = resolveRange({ from, to });
  const domain = [
    'charge',
    'refund',
    'payout',
    'adjustment',
    'provider_fee',
    'promo_discount',
    'gift_card_issue',
    'gift_card_purchase',
    'gift_card_redeem',
    'gift_card_void',
    'gift_card_refund',
    'gift_card_reversal',
  ];
  const match = {
    createdAt: { $gte: range.from, $lt: range.to },
    type: { $in: domain },
  };
  if (currency) match.currency = currency;
  const trunc = { date: '$createdAt', unit: granularity, timezone };
  if (granularity === 'week') trunc.startOfWeek = 'monday';
  const rows = await LedgerEntry.aggregate([
    { $match: match },
    {
      $group: {
        _id: {
          currency: '$currency',
          period: { $dateTrunc: trunc },
          type: '$type',
          direction: '$direction',
          account: '$account',
        },
        amountMinor: { $sum: '$amountMinor' },
        count: { $sum: 1 },
      },
    },
    { $sort: { '_id.currency': 1, '_id.period': 1 } },
  ]);

  const currencies = new Map();
  rows.forEach((row) => {
    const { currency: rowCurrency, period } = row._id;
    if (!currencies.has(rowCurrency)) currencies.set(rowCurrency, { currency: rowCurrency, points: new Map() });
    const entry = currencies.get(rowCurrency);
    const periodKey = period.toISOString();
    if (!entry.points.has(periodKey)) entry.points.set(periodKey, { period, ...emptyLedgerSummary() });
    applyLedgerSummaryRow(entry.points.get(periodKey), row);
  });

  const result = [...currencies.values()]
    .sort((left, right) => left.currency.localeCompare(right.currency))
    .map((entry) => {
      const points = [...entry.points.values()]
        .sort((left, right) => left.period - right.period)
        .map((point) => finalizeLedgerSummary(point));
      const totals = points.reduce((sum, point) => {
        addLedgerSummaryTotals(sum, point);
        return sum;
      }, emptyLedgerSummary());
      return { currency: entry.currency, points, totals: finalizeLedgerSummary(totals) };
    });

  return { ...baseRangePayload(range), timezone, granularity, currency: currency || null, currencies: result };
};

const paymentAttributionStages = (match) => [
  { $match: match },
  {
    $lookup: {
      from: Booking.collection.name,
      localField: 'booking',
      foreignField: '_id',
      as: 'booking',
    },
  },
  { $unwind: '$booking' },
  {
    $lookup: {
      from: Tour.collection.name,
      localField: 'booking.tour',
      foreignField: '_id',
      as: 'tour',
    },
  },
  { $unwind: { path: '$tour', preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: Attraction.collection.name,
      localField: 'tour.attraction',
      foreignField: '_id',
      as: 'attraction',
    },
  },
  { $unwind: { path: '$attraction', preserveNullAndEmptyArrays: true } },
  {
    $lookup: {
      from: Destination.collection.name,
      localField: 'attraction.destination',
      foreignField: '_id',
      as: 'destination',
    },
  },
  { $unwind: { path: '$destination', preserveNullAndEmptyArrays: true } },
  {
    $addFields: {
      netRevenueMinor: {
        $subtract: [
          {
            $cond: [{ $gt: ['$receivedAmountMinor', 0] }, '$receivedAmountMinor', '$amountMinor'],
          },
          { $ifNull: ['$refundedAmountMinor', 0] },
        ],
      },
    },
  },
];

const paidPaymentMatch = (range, currency) => ({
  paidAt: { $gte: range.from, $lt: range.to },
  status: { $in: PAID_PAYMENT_STATUSES },
  ...(currency ? { currency } : {}),
});

const topTours = async ({ from, to, currency, limit = 10 } = {}) => {
  const range = resolveRange({ from, to });
  const rows = await Payment.aggregate([
    ...paymentAttributionStages(paidPaymentMatch(range, currency)),
    { $match: { 'tour._id': { $ne: null } } },
    {
      $group: {
        _id: { tour: '$tour._id', currency: '$currency' },
        revenueMinor: { $sum: '$netRevenueMinor' },
        paymentCount: { $sum: 1 },
        bookingIds: { $addToSet: '$booking._id' },
        tour: { $first: '$tour' },
        destination: { $first: '$destination' },
      },
    },
    {
      $project: {
        _id: 0,
        tour: { id: '$_id.tour', name: '$tour.name', slug: '$tour.slug' },
        destination: {
          id: '$destination._id',
          name: '$destination.name',
          slug: '$destination.slug',
        },
        currency: '$_id.currency',
        revenueMinor: 1,
        paymentCount: 1,
        bookingCount: { $size: '$bookingIds' },
      },
    },
    { $sort: { revenueMinor: -1, paymentCount: -1 } },
    { $limit: limit },
  ]);
  return {
    ...baseRangePayload(range),
    currency: currency || null,
    limit,
    results: rows,
  };
};

const topDestinations = async ({ from, to, currency, limit = 10 } = {}) => {
  const range = resolveRange({ from, to });
  const rows = await Payment.aggregate([
    ...paymentAttributionStages(paidPaymentMatch(range, currency)),
    { $match: { 'destination._id': { $ne: null } } },
    {
      $group: {
        _id: { destination: '$destination._id', currency: '$currency' },
        revenueMinor: { $sum: '$netRevenueMinor' },
        paymentCount: { $sum: 1 },
        bookingIds: { $addToSet: '$booking._id' },
        tourIds: { $addToSet: '$tour._id' },
        destination: { $first: '$destination' },
      },
    },
    {
      $project: {
        _id: 0,
        destination: {
          id: '$_id.destination',
          name: '$destination.name',
          slug: '$destination.slug',
        },
        currency: '$_id.currency',
        revenueMinor: 1,
        paymentCount: 1,
        bookingCount: { $size: '$bookingIds' },
        tourCount: { $size: '$tourIds' },
      },
    },
    { $sort: { revenueMinor: -1, paymentCount: -1 } },
    { $limit: limit },
  ]);
  return {
    ...baseRangePayload(range),
    currency: currency || null,
    limit,
    results: rows,
  };
};

const bookingConversion = async ({ from, to } = {}) => {
  const range = resolveRange({ from, to });
  const [row] = await Booking.aggregate([
    { $match: { createdAt: { $gte: range.from, $lt: range.to } } },
    {
      $group: {
        _id: null,
        created: { $sum: 1 },
        paid: { $sum: { $cond: [{ $ne: ['$paidAt', null] }, 1, 0] } },
        confirmed: { $sum: { $cond: [{ $ne: ['$confirmedAt', null] }, 1, 0] } },
        completed: { $sum: { $cond: [{ $ne: ['$completedAt', null] }, 1, 0] } },
        cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
      },
    },
  ]);
  const counts = row
    ? {
        created: row.created,
        paid: row.paid,
        confirmed: row.confirmed,
        completed: row.completed,
        cancelled: row.cancelled,
      }
    : { created: 0, paid: 0, confirmed: 0, completed: 0, cancelled: 0 };
  return {
    ...baseRangePayload(range),
    counts,
    rates: {
      createdToPaid: rate(counts.paid, counts.created),
      createdToConfirmed: rate(counts.confirmed, counts.created),
      createdToCompleted: rate(counts.completed, counts.created),
      paidToConfirmed: rate(counts.confirmed, counts.paid),
      paidToCompleted: rate(counts.completed, counts.paid),
      cancellation: rate(counts.cancelled, counts.created),
    },
  };
};

const cancellationsAndRefunds = async ({ from, to, currency } = {}) => {
  const range = resolveRange({ from, to });
  const bookingMatch = { createdAt: { $gte: range.from, $lt: range.to } };
  if (currency) bookingMatch.currency = currency;
  const [cancellations, refunds, charges] = await Promise.all([
    Booking.aggregate([
      { $match: bookingMatch },
      {
        $group: {
          _id: '$currency',
          totalBookings: { $sum: 1 },
          cancelledBookings: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
          completedBookings: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          noShowBookings: { $sum: { $cond: [{ $eq: ['$status', 'no-show'] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Refund.aggregate([
      {
        $match: {
          status: 'succeeded',
          processedAt: { $gte: range.from, $lt: range.to },
          ...(currency ? { currency } : {}),
        },
      },
      { $group: { _id: '$currency', count: { $sum: 1 }, amountMinor: { $sum: '$amountMinor' } } },
      { $sort: { _id: 1 } },
    ]),
    LedgerEntry.aggregate([
      {
        $match: {
          type: 'charge',
          createdAt: { $gte: range.from, $lt: range.to },
          ...(currency ? { currency } : {}),
        },
      },
      { $group: { _id: '$currency', grossMinor: { $sum: '$amountMinor' } } },
      { $sort: { _id: 1 } },
    ]),
  ]);
  const refundByCurrency = new Map(refunds.map((row) => [row._id, row]));
  const chargeByCurrency = new Map(charges.map((row) => [row._id, row]));
  const currencies = new Set([
    ...cancellations.map((row) => row._id),
    ...refunds.map((row) => row._id),
    ...charges.map((row) => row._id),
  ]);
  return {
    ...baseRangePayload(range),
    currency: currency || null,
    cancellations: cancellations.map((row) => ({
      currency: row._id,
      totalBookings: row.totalBookings,
      cancelledBookings: row.cancelledBookings,
      completedBookings: row.completedBookings,
      noShowBookings: row.noShowBookings,
      cancellationRate: rate(row.cancelledBookings, row.totalBookings),
    })),
    refunds: [...currencies].sort().map((rowCurrency) => {
      const refund = refundByCurrency.get(rowCurrency);
      const charge = chargeByCurrency.get(rowCurrency);
      const amountMinor = refund ? refund.amountMinor : 0;
      const grossMinor = charge ? charge.grossMinor : 0;
      return {
        currency: rowCurrency,
        count: refund ? refund.count : 0,
        amountMinor,
        grossChargesMinor: grossMinor,
        refundRate: rate(amountMinor, grossMinor),
      };
    }),
  };
};

const guideEarnings = async ({ from, to, currency, limit = 100 } = {}) => {
  const range = resolveRange({ from, to });
  const match = {
    status: 'paid',
    processedAt: { $gte: range.from, $lt: range.to },
    ...(currency ? { currency } : {}),
  };
  const [rows, totals] = await Promise.all([
    Payout.aggregate([
      { $match: match },
      {
        $group: {
          _id: { recipient: '$recipient', currency: '$currency' },
          paidEarningsMinor: { $sum: '$amountMinor' },
          payoutCount: { $sum: 1 },
          lastPaidAt: { $max: '$processedAt' },
        },
      },
      {
        $lookup: {
          from: User.collection.name,
          localField: '_id.recipient',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          recipient: {
            id: '$_id.recipient',
            username: '$user.username',
            email: '$user.email',
          },
          currency: '$_id.currency',
          paidEarningsMinor: 1,
          payoutCount: 1,
          lastPaidAt: 1,
        },
      },
      { $sort: { paidEarningsMinor: -1, payoutCount: -1 } },
      { $limit: limit },
    ]),
    Payout.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$currency',
          paidEarningsMinor: { $sum: '$amountMinor' },
          payoutCount: { $sum: 1 },
        },
      },
      { $project: { _id: 0, currency: '$_id', paidEarningsMinor: 1, payoutCount: 1 } },
      { $sort: { currency: 1 } },
    ]),
  ]);
  return {
    ...baseRangePayload(range),
    currency: currency || null,
    results: rows,
    totals,
  };
};

module.exports = {
  revenueOverTime,
  ledgerSummary,
  topTours,
  topDestinations,
  bookingConversion,
  cancellationsAndRefunds,
  guideEarnings,
};
