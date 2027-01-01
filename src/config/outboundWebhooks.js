const OUTBOUND_WEBHOOK_EVENTS = Object.freeze([
  'booking.created',
  'booking.confirmed',
  'booking.cancelled',
  'booking.completed',
  'booking.no_show',
  'payment.succeeded',
  'payment.failed',
  'refund.completed',
  'guide.verified',
]);

const OUTBOUND_WEBHOOK_EVENT_SET = new Set(OUTBOUND_WEBHOOK_EVENTS);

module.exports = { OUTBOUND_WEBHOOK_EVENTS, OUTBOUND_WEBHOOK_EVENT_SET };
