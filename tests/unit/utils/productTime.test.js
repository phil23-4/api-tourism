const {
  PRODUCT_TIMEZONE,
  dateKeyInTimeZone,
  isDateKeyBeforeToday,
  todayDateKey,
} = require('../../../src/utils/productTime');

describe('product timezone date boundaries', () => {
  test('uses Africa/Harare and flips the calendar day at local midnight', () => {
    expect(PRODUCT_TIMEZONE).toBe('Africa/Harare');
    expect(dateKeyInTimeZone('2026-12-24T21:59:59.000Z')).toBe('2026-12-24');
    expect(dateKeyInTimeZone('2026-12-24T22:00:00.000Z')).toBe('2026-12-25');
    expect(todayDateKey(new Date('2026-12-24T21:59:59.000Z'))).toBe('2026-12-24');
    expect(todayDateKey(new Date('2026-12-24T22:00:00.000Z'))).toBe('2026-12-25');

    expect(isDateKeyBeforeToday('2026-12-24', new Date('2026-12-24T21:59:59.000Z'))).toBe(false);
    expect(isDateKeyBeforeToday('2026-12-24', new Date('2026-12-24T22:00:00.000Z'))).toBe(true);
    expect(isDateKeyBeforeToday('2026-12-25', new Date('2026-12-24T22:00:00.000Z'))).toBe(false);
  });

  test('handles a DST jump without changing the local calendar key', () => {
    // New York changes from EST (UTC-5) to EDT (UTC-4) at 02:00 on 2026-03-08.
    expect(dateKeyInTimeZone('2026-03-08T04:59:59.000Z', 'America/New_York')).toBe('2026-03-07');
    expect(dateKeyInTimeZone('2026-03-08T05:00:00.000Z', 'America/New_York')).toBe('2026-03-08');
    expect(dateKeyInTimeZone('2026-03-08T06:59:59.000Z', 'America/New_York')).toBe('2026-03-08');
    expect(dateKeyInTimeZone('2026-03-08T07:00:00.000Z', 'America/New_York')).toBe('2026-03-08');
  });
});
