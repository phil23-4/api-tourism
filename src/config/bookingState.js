// One source of truth for booking lifecycle transitions.
//
// Actor labels document the existing route/service boundary:
// - admin: routes requiring `manageBookings`
// - owner: the traveller who owns the booking (or an admin acting as owner)
// - payment: a successful payment confirms a pending booking
// - hold-expiry: the scheduled expiry worker
//
// Terminal states have no outgoing transitions.
const BOOKING_TRANSITIONS = Object.freeze({
  pending: Object.freeze({
    confirmed: Object.freeze(['admin', 'payment']),
    cancelled: Object.freeze(['owner', 'admin', 'hold-expiry']),
  }),
  confirmed: Object.freeze({
    completed: Object.freeze(['admin']),
    cancelled: Object.freeze(['owner', 'admin']),
    'no-show': Object.freeze(['admin']),
  }),
  completed: Object.freeze({}),
  cancelled: Object.freeze({}),
  'no-show': Object.freeze({}),
});

const CAPACITY_HOLDING_STATUSES = Object.freeze(['pending', 'confirmed', 'completed', 'no-show']);
const PAID_PAYMENT_STATUSES = Object.freeze(['paid', 'deposit_paid', 'partially_refunded', 'refunded']);

const canTransition = (from, to) => Boolean(BOOKING_TRANSITIONS[from] && BOOKING_TRANSITIONS[from][to]);

module.exports = {
  BOOKING_TRANSITIONS,
  CAPACITY_HOLDING_STATUSES,
  PAID_PAYMENT_STATUSES,
  canTransition,
};
