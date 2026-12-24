const { BOOKING_TRANSITIONS, canTransition } = require('../../../src/config/bookingState');

describe('booking state transitions', () => {
  test('declares one transition table for every booking status', () => {
    expect(Object.keys(BOOKING_TRANSITIONS).sort()).toEqual(['cancelled', 'completed', 'confirmed', 'no-show', 'pending']);
    expect(Object.keys(BOOKING_TRANSITIONS.pending).sort()).toEqual(['cancelled', 'confirmed']);
    expect(Object.keys(BOOKING_TRANSITIONS.confirmed).sort()).toEqual(['cancelled', 'completed', 'no-show']);
    expect(BOOKING_TRANSITIONS.cancelled).toEqual({});
    expect(BOOKING_TRANSITIONS.completed).toEqual({});
    expect(BOOKING_TRANSITIONS['no-show']).toEqual({});
  });

  test('does not allow transitions out of terminal states', () => {
    expect(canTransition('pending', 'confirmed')).toBe(true);
    expect(canTransition('confirmed', 'cancelled')).toBe(true);
    expect(canTransition('completed', 'cancelled')).toBe(false);
    expect(canTransition('cancelled', 'confirmed')).toBe(false);
    expect(canTransition('no-show', 'completed')).toBe(false);
  });
});
