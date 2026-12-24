/* eslint-disable no-param-reassign */
const Joi = require('joi');
const { Booking, Payment, Payout, Review, User } = require('../../models');
const { registerExporter } = require('./registry');

const bookingStatuses = ['pending', 'confirmed', 'completed', 'cancelled', 'no-show'];
const paymentStatuses = [
  'requires_payment',
  'requires_action',
  'processing',
  'requires_capture',
  'requires_reconciliation',
  'succeeded',
  'failed',
  'cancelled',
  'partially_refunded',
  'refunded',
];
const paymentStatusesForBookings = [
  'unpaid',
  'requires_payment',
  'deposit_paid',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
];
const refundStatuses = ['none', 'pending', 'refunded', 'failed'];
const paymentMethods = ['card', 'ecocash', 'onemoney', 'innbucks', 'paynow', 'other'];
const paymentPurposes = ['full', 'deposit', 'balance'];
const payoutStatuses = ['pending', 'processing', 'paid', 'partially_reversed', 'failed'];
const payoutProviders = ['stripe_connect', 'paynow', 'manual'];

const dateRange = {
  from: Joi.date().iso(),
  to: Joi.date().iso(),
};

const validRange = (value, helpers) => {
  if (value.from && value.to && new Date(value.from) >= new Date(value.to)) {
    return helpers.message('from must be before to');
  }
  return value;
};

const validAdditionalRanges = (value, helpers) => {
  if (value.departureFrom && value.departureTo && new Date(value.departureFrom) >= new Date(value.departureTo)) {
    return helpers.message('departureFrom must be before departureTo');
  }
  if (value.minRating !== undefined && value.maxRating !== undefined && value.minRating > value.maxRating) {
    return helpers.message('minRating must not exceed maxRating');
  }
  if (value.rating !== undefined && (value.minRating !== undefined || value.maxRating !== undefined)) {
    return helpers.message('rating cannot be combined with minRating or maxRating');
  }
  return value;
};

const rangeFilters = (fields = {}) => Joi.object({ ...dateRange, ...fields }).custom(validRange);

const applyDateRange = (query, filters, field = 'createdAt', fromKey = 'from', toKey = 'to') => {
  if (!filters[fromKey] && !filters[toKey]) return;
  query[field] = {};
  if (filters[fromKey]) query[field].$gte = new Date(filters[fromKey]);
  if (filters[toKey]) query[field].$lt = new Date(filters[toKey]);
};

const objectId = Joi.string().hex().length(24);

registerExporter({
  kind: 'operations.bookings',
  permission: 'bookings.read',
  readPermission: 'bookings.read',
  description: 'Booking lifecycle, amounts, and payment state without customer notes or contact details',
  filtersSchema: rangeFilters({
    status: Joi.string().valid(...bookingStatuses),
    paymentStatus: Joi.string().valid(...paymentStatusesForBookings),
    refundStatus: Joi.string().valid(...refundStatuses),
    currency: Joi.string().valid('USD', 'ZiG'),
    tour: objectId,
    user: objectId,
    departureFrom: Joi.date().iso(),
    departureTo: Joi.date().iso(),
  }).custom(validAdditionalRanges),
  columns: [
    'id',
    'user',
    'tour',
    'status',
    'paymentStatus',
    'refundStatus',
    'currency',
    'partySize',
    'unitPriceMinor',
    'totalPriceMinor',
    'subtotalMinor',
    'promoDiscountMinor',
    'giftCardCreditMinor',
    'amountDueMinor',
    'paidAmountMinor',
    'refundAmountMinor',
    'departureDate',
    'createdAt',
    'confirmedAt',
    'cancelledAt',
    'completedAt',
    'paidAt',
    'fullyPaidAt',
  ],
  async *iterate(filters = {}) {
    const query = {};
    applyDateRange(query, filters);
    applyDateRange(query, filters, 'departureDate', 'departureFrom', 'departureTo');
    ['status', 'paymentStatus', 'refundStatus', 'currency', 'tour', 'user'].forEach((key) => {
      if (filters[key]) query[key] = filters[key];
    });
    const cursor = Booking.find(query)
      .select(
        '_id user tour status paymentStatus refundStatus currency partySize unitPriceMinor totalPriceMinor subtotalMinor promoDiscountMinor giftCardCreditMinor amountDueMinor paidAmountMinor refundAmountMinor departureDate createdAt confirmedAt cancelledAt completedAt paidAt fullyPaidAt'
      )
      .sort({ createdAt: 1, _id: 1 })
      .lean()
      .cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const booking of cursor) {
      yield {
        id: booking._id,
        user: booking.user,
        tour: booking.tour,
        status: booking.status,
        paymentStatus: booking.paymentStatus,
        refundStatus: booking.refundStatus,
        currency: booking.currency,
        partySize: booking.partySize,
        unitPriceMinor: booking.unitPriceMinor,
        totalPriceMinor: booking.totalPriceMinor,
        subtotalMinor: booking.subtotalMinor,
        promoDiscountMinor: booking.promoDiscountMinor,
        giftCardCreditMinor: booking.giftCardCreditMinor,
        amountDueMinor: booking.amountDueMinor,
        paidAmountMinor: booking.paidAmountMinor,
        refundAmountMinor: booking.refundAmountMinor,
        departureDate: booking.departureDate,
        createdAt: booking.createdAt,
        confirmedAt: booking.confirmedAt,
        cancelledAt: booking.cancelledAt,
        completedAt: booking.completedAt,
        paidAt: booking.paidAt,
        fullyPaidAt: booking.fullyPaidAt,
      };
    }
  },
});

registerExporter({
  kind: 'operations.payments',
  permission: 'payments.read',
  readPermission: 'payments.read',
  description: 'Payment lifecycle and amount snapshots without provider secrets or raw payloads',
  filtersSchema: rangeFilters({
    status: Joi.string().valid(...paymentStatuses),
    provider: Joi.string().valid('stripe', 'paynow'),
    method: Joi.string().valid(...paymentMethods),
    currency: Joi.string().valid('USD', 'ZiG'),
    purpose: Joi.string().valid(...paymentPurposes),
    booking: objectId,
    user: objectId,
  }),
  columns: [
    'id',
    'reference',
    'booking',
    'user',
    'provider',
    'method',
    'currency',
    'amountMinor',
    'receivedAmountMinor',
    'refundedAmountMinor',
    'capturedAmountMinor',
    'status',
    'purpose',
    'providerPaymentId',
    'paidAt',
    'failedAt',
    'cancelledAt',
    'createdAt',
  ],
  async *iterate(filters = {}) {
    const query = {};
    applyDateRange(query, filters);
    ['status', 'provider', 'method', 'currency', 'purpose', 'booking', 'user'].forEach((key) => {
      if (filters[key]) query[key] = filters[key];
    });
    const cursor = Payment.find(query)
      .select(
        '_id reference booking user provider method currency amountMinor receivedAmountMinor refundedAmountMinor capturedAmountMinor status purpose providerPaymentId paidAt failedAt cancelledAt createdAt'
      )
      .sort({ createdAt: 1, _id: 1 })
      .lean()
      .cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const payment of cursor) {
      yield {
        id: payment._id,
        reference: payment.reference,
        booking: payment.booking,
        user: payment.user,
        provider: payment.provider,
        method: payment.method,
        currency: payment.currency,
        amountMinor: payment.amountMinor,
        receivedAmountMinor: payment.receivedAmountMinor,
        refundedAmountMinor: payment.refundedAmountMinor,
        capturedAmountMinor: payment.capturedAmountMinor,
        status: payment.status,
        purpose: payment.purpose,
        providerPaymentId: payment.providerPaymentId,
        paidAt: payment.paidAt,
        failedAt: payment.failedAt,
        cancelledAt: payment.cancelledAt,
        createdAt: payment.createdAt,
      };
    }
  },
});

registerExporter({
  kind: 'operations.payouts',
  permission: 'payouts.read',
  readPermission: 'payouts.read',
  description: 'Operator payout lifecycle and amounts without internal notes or provider credentials',
  filtersSchema: rangeFilters({
    status: Joi.string().valid(...payoutStatuses),
    provider: Joi.string().valid(...payoutProviders),
    currency: Joi.string().valid('USD', 'ZiG'),
    recipient: objectId,
    booking: objectId,
  }),
  columns: [
    'id',
    'reference',
    'recipient',
    'booking',
    'requestedBy',
    'amountMinor',
    'currency',
    'provider',
    'providerTransferId',
    'status',
    'processedAt',
    'createdAt',
  ],
  async *iterate(filters = {}) {
    const query = {};
    applyDateRange(query, filters);
    ['status', 'provider', 'currency', 'recipient', 'booking'].forEach((key) => {
      if (filters[key]) query[key] = filters[key];
    });
    const cursor = Payout.find(query)
      .select(
        '_id reference recipient booking requestedBy amountMinor currency provider providerTransferId status processedAt createdAt'
      )
      .sort({ createdAt: 1, _id: 1 })
      .lean()
      .cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const payout of cursor) {
      yield {
        id: payout._id,
        reference: payout.reference,
        recipient: payout.recipient,
        booking: payout.booking,
        requestedBy: payout.requestedBy,
        amountMinor: payout.amountMinor,
        currency: payout.currency,
        provider: payout.provider,
        providerTransferId: payout.providerTransferId,
        status: payout.status,
        processedAt: payout.processedAt,
        createdAt: payout.createdAt,
      };
    }
  },
});

registerExporter({
  kind: 'operations.people',
  permission: 'people.read',
  readPermission: 'people.read',
  description: 'Account directory fields for authorised operators without credentials, preferences, or profile data',
  filtersSchema: rangeFilters({
    role: Joi.string().trim().max(64),
    active: Joi.boolean(),
    isEmailVerified: Joi.boolean(),
  }),
  columns: ['id', 'username', 'email', 'role', 'isEmailVerified', 'active', 'createdAt'],
  async *iterate(filters = {}) {
    const query = {};
    applyDateRange(query, filters);
    ['role', 'active', 'isEmailVerified'].forEach((key) => {
      if (filters[key] !== undefined && filters[key] !== null) query[key] = filters[key];
    });
    const cursor = User.find(query)
      .setOptions({ includeDeleted: true })
      .select('_id username email role isEmailVerified +active createdAt')
      .sort({ createdAt: 1, _id: 1 })
      .lean()
      .cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const user of cursor) {
      yield {
        id: user._id,
        username: user.username,
        email: user.email,
        role: user.role,
        isEmailVerified: user.isEmailVerified,
        active: user.active,
        createdAt: user.createdAt,
      };
    }
  },
});

registerExporter({
  kind: 'operations.reviews',
  permission: 'reviews.read',
  readPermission: 'reviews.read',
  description: 'Review content and moderation status without internal moderation notes or report records',
  filtersSchema: rangeFilters({
    status: Joi.string().valid('published', 'flagged', 'hidden'),
    rating: Joi.number().integer().min(1).max(5),
    minRating: Joi.number().integer().min(1).max(5),
    maxRating: Joi.number().integer().min(1).max(5),
    tour: objectId,
    attraction: objectId,
    user: objectId,
  }).custom(validAdditionalRanges),
  columns: [
    'id',
    'user',
    'authorUsername',
    'rating',
    'review',
    'tour',
    'attraction',
    'status',
    'reportedCount',
    'moderatedAt',
    'createdAt',
  ],
  async *iterate(filters = {}) {
    const query = {};
    applyDateRange(query, filters);
    ['status', 'rating', 'tour', 'attraction', 'user'].forEach((key) => {
      if (filters[key] !== undefined && filters[key] !== null) query[key] = filters[key];
    });
    if (filters.minRating !== undefined || filters.maxRating !== undefined) {
      query.rating = {};
      if (filters.minRating !== undefined) query.rating.$gte = filters.minRating;
      if (filters.maxRating !== undefined) query.rating.$lte = filters.maxRating;
    }
    const cursor = Review.find(query)
      .select('_id user authorSnapshot.username rating review tour attraction status reportedCount moderatedAt createdAt')
      .sort({ createdAt: 1, _id: 1 })
      .lean()
      .cursor();
    // eslint-disable-next-line no-restricted-syntax
    for await (const review of cursor) {
      yield {
        id: review._id,
        user: review.user,
        authorUsername: review.authorSnapshot ? review.authorSnapshot.username : null,
        rating: review.rating,
        review: review.review,
        tour: review.tour || null,
        attraction: review.attraction || null,
        status: review.status,
        reportedCount: review.reportedCount,
        moderatedAt: review.moderatedAt,
        createdAt: review.createdAt,
      };
    }
  },
});
