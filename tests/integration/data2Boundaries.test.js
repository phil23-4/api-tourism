/* eslint-disable no-await-in-loop, no-restricted-syntax */
const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { ExportJob, LedgerEntry, Review, Tour } = require('../../src/models');
const { admin, userOne, insertUsers } = require('../fixtures/user.fixture');
const { userOneAccessToken } = require('../fixtures/token.fixture');
const { todayDateKey } = require('../../src/utils/productTime');
const exportService = require('../../src/services/export.service');
const { getExporter } = require('../../src/services/exports/registry');

setupTestDB();

const shiftDateKey = (dateKey, days) => {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const createTour = (overrides = {}) =>
  Tour.create({
    name: 'DATA-2 boundary test tour',
    duration: 2,
    maxGroupSize: 4,
    difficulty: 'easy',
    price: 100,
    description: 'A tour used to test DATA-2 boundaries.',
    startDates: [new Date('2027-02-01T00:00:00.000Z')],
    locations: [{ type: 'Point', coordinates: [31.03, -17.82] }],
    currency: 'USD',
    ...overrides,
  });

describe('DATA-2 booking departure boundary', () => {
  test('rejects a departure before today in Africa/Harare and accepts today', async () => {
    await insertUsers([userOne]);
    const today = todayDateKey();
    const yesterday = shiftDateKey(today, -1);
    const tomorrow = shiftDateKey(today, 1);
    const tour = await createTour({
      name: 'DATA-2 timezone boundary tour',
      startDates: [yesterday, today, tomorrow].map((date) => new Date(`${date}T00:00:00.000Z`)),
    });

    const past = await request(app)
      .post('/v1/bookings')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ tour: tour._id.toHexString(), departureDate: yesterday, partySize: 1 })
      .expect(httpStatus.BAD_REQUEST);
    expect(past.body.errorCode).toBe('DEPARTURE_IN_PAST');

    const allowed = await request(app)
      .post('/v1/bookings')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .send({ tour: tour._id.toHexString(), departureDate: today, partySize: 1 })
      .expect(httpStatus.CREATED);
    expect(allowed.body.booking.departureDate.slice(0, 10)).toBe(today);
  });
});

describe('DATA-2 ledger export boundaries', () => {
  test('uses a half-open [from, to) interval and rejects reversed/equal ranges', async () => {
    await insertUsers([admin]);
    const from = new Date('2026-12-10T00:00:00.000Z');
    const to = new Date('2026-12-11T00:00:00.000Z');
    const timestamps = [new Date(from.getTime() - 1), from, new Date(to.getTime() - 1), to];
    for (let index = 0; index < timestamps.length; index += 1) {
      const entry = await LedgerEntry.create({
        dedupeKey: `data2-ledger-boundary:${index}`,
        type: 'adjustment',
        direction: 'in',
        account: 'platform_cash',
        amountMinor: 100 + index,
        currency: 'USD',
        description: `boundary-${index}`,
      });
      await LedgerEntry.collection.updateOne(
        { _id: entry._id },
        { $set: { createdAt: timestamps[index], updatedAt: timestamps[index] } }
      );
    }

    const exporter = getExporter('accounting.ledger');
    const { error, value } = exporter.filtersSchema.validate(
      { from: from.toISOString(), to: to.toISOString() },
      { abortEarly: false, stripUnknown: true, convert: true }
    );
    expect(error).toBeUndefined();
    const descriptions = [];
    for await (const record of exporter.iterate(value)) descriptions.push(record.description);
    expect(descriptions).toEqual(['boundary-1', 'boundary-2']);

    await expect(
      exportService.createExport({
        kind: 'accounting.ledger',
        filters: { from: to.toISOString(), to: from.toISOString() },
        actor: admin,
      })
    ).rejects.toMatchObject({ statusCode: httpStatus.BAD_REQUEST, errorCode: 'INVALID_EXPORT_FILTERS' });
    await expect(
      exportService.createExport({
        kind: 'accounting.ledger',
        filters: { from: from.toISOString(), to: from.toISOString() },
        actor: admin,
      })
    ).rejects.toMatchObject({ statusCode: httpStatus.BAD_REQUEST, errorCode: 'INVALID_EXPORT_FILTERS' });
  });
});

describe('DATA-2 offset pagination tie-breakers', () => {
  test('the shared paginator appends _id so equal timestamps have a stable order', async () => {
    await insertUsers([userOne]);
    const reviews = [];
    for (let index = 0; index < 3; index += 1) {
      const tour = await createTour({ name: `DATA-2 pagination tour ${index}` });
      reviews.push(
        await Review.create({
          review: `DATA-2 pagination review ${index}`,
          rating: 4,
          tour: tour._id,
          user: userOne._id,
        })
      );
    }
    const sameTime = new Date('2026-12-10T12:00:00.000Z');
    await Review.collection.updateMany(
      { _id: { $in: reviews.map((review) => review._id) } },
      { $set: { createdAt: sameTime, updatedAt: sameTime } }
    );

    const expected = reviews
      .map((review) => String(review._id))
      .sort()
      .reverse();
    const first = await Review.paginate(
      { _id: { $in: reviews.map((review) => review._id) } },
      { sortBy: 'createdAt:desc', limit: 2, page: 1 }
    );
    const second = await Review.paginate(
      { _id: { $in: reviews.map((review) => review._id) } },
      { sortBy: 'createdAt:desc', limit: 2, page: 2 }
    );
    expect([...first.results, ...second.results].map((review) => String(review._id))).toEqual(expected);
  });

  test('a direct export listing also breaks equal timestamps by _id', async () => {
    await insertUsers([admin]);
    const first = await ExportJob.create({
      kind: 'audit.events',
      format: 'csv',
      filters: {},
      requestedBy: admin._id,
      status: 'completed',
    });
    const second = await ExportJob.create({
      kind: 'audit.events',
      format: 'csv',
      filters: {},
      requestedBy: admin._id,
      status: 'completed',
    });
    const sameTime = new Date('2026-12-10T12:00:00.000Z');
    await ExportJob.collection.updateMany(
      { _id: { $in: [first._id, second._id] } },
      { $set: { createdAt: sameTime, updatedAt: sameTime } }
    );
    const pageOne = await exportService.listExports({
      actor: admin,
      kind: 'audit.events',
      page: 1,
      limit: 1,
    });
    const pageTwo = await exportService.listExports({
      actor: admin,
      kind: 'audit.events',
      page: 2,
      limit: 1,
    });
    expect([...pageOne.results, ...pageTwo.results].map((job) => job.id)).toEqual(
      [first, second]
        .map((job) => job.id)
        .sort()
        .reverse()
    );
  });
});
