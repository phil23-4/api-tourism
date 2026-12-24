/* eslint-disable security/detect-object-injection */
const PRODUCT_TIMEZONE = 'Africa/Harare';

const formatterCache = new Map();
const formatterFor = (timeZone) => {
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(
      timeZone,
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    );
  }
  return formatterCache.get(timeZone);
};

/**
 * Return a YYYY-MM-DD calendar key in the provided IANA timezone. This is
 * intentionally independent of the process timezone and handles DST offsets
 * through Intl's timezone database.
 */
const dateKeyInTimeZone = (value, timeZone = PRODUCT_TIMEZONE) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid date');
  const parts = formatterFor(timeZone).formatToParts(date);
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const todayDateKey = (now = new Date(), timeZone = PRODUCT_TIMEZONE) => dateKeyInTimeZone(now, timeZone);

const isDateKeyBeforeToday = (dateKey, now = new Date(), timeZone = PRODUCT_TIMEZONE) =>
  String(dateKey) < todayDateKey(now, timeZone);

module.exports = { PRODUCT_TIMEZONE, dateKeyInTimeZone, todayDateKey, isDateKeyBeforeToday };
