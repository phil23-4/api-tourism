const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction, Destination, Tour } = require('../../src/models');

setupTestDB();

const seed = async () => {
  const destination = await Destination.create({
    name: 'Stats Destination',
    summary: 'Stats summary',
    location: { type: 'Point', coordinates: [31.05, -17.83] },
  });

  const attraction = await Attraction.create({
    attractionName: 'Stats Attraction',
    location: { type: 'Point', coordinates: [31.05, -17.83] },
    destination: destination._id,
    ratingsAverage: 4.7,
    ratingsQuantity: 5,
  });

  await Tour.create({
    name: 'Stats Tour One',
    duration: 1,
    maxGroupSize: 1,
    difficulty: 'easy',
    price: 100,
    description: 'Tour one',
    attraction: attraction._id,
    ratingsAverage: 4.8,
    startDates: [new Date('2027-01-15')],
  });
  await Tour.create({
    name: 'Stats Tour Two',
    duration: 2,
    maxGroupSize: 2,
    difficulty: 'easy',
    price: 200,
    description: 'Tour two',
    attraction: attraction._id,
    ratingsAverage: 4.6,
    startDates: [new Date('2027-02-15')],
  });
  await Tour.create({
    name: 'Secret Stats Tour',
    duration: 3,
    maxGroupSize: 3,
    difficulty: 'easy',
    price: 300,
    description: 'Secret tour',
    attraction: attraction._id,
    ratingsAverage: 5,
    secretTour: true,
    startDates: [new Date('2027-03-15')],
  });
};

describe('Statistics routes', () => {
  test('GET /v1/tours/tour-stats returns real ratings and excludes secret tours', async () => {
    await seed();

    const res = await request(app).get('/v1/tours/tour-stats').expect(httpStatus.OK);
    const easy = res.body.stats.find((stat) => stat._id === 'EASY');

    expect(easy).toMatchObject({ numTours: 2, averageRating: 4.7 });
  });

  test('GET /v1/attractions/attraction-stats counts tours and keeps the destination', async () => {
    await seed();

    const res = await request(app).get('/v1/attractions/attraction-stats').expect(httpStatus.OK);

    expect(res.body.stats[0]).toMatchObject({
      'Number of attractions': 1,
      'Number of tours': 2,
      'Number of Ratings': 5,
      'Average Rating': 4.7,
      Destination: { name: 'Stats Destination' },
    });
  });

  test('GET /v1/tours/monthly-plan/:year excludes secret tours and validates the year', async () => {
    await seed();

    const res = await request(app).get('/v1/tours/monthly-plan/2027').expect(httpStatus.OK);
    const names = res.body.plan.flatMap((month) => month.tours);

    expect(names).toEqual(expect.arrayContaining(['Stats Tour One', 'Stats Tour Two']));
    expect(names).not.toContain('Secret Stats Tour');

    await request(app).get('/v1/tours/monthly-plan/not-a-year').expect(httpStatus.BAD_REQUEST);
  });
});
