const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction, Destination, Tour } = require('../../src/models');

setupTestDB();

const location = { type: 'Point', coordinates: [31.05, -17.83] };
const center = '-17.83,31.05';

const createPlaces = async () => {
  const destination = await Destination.create({
    name: 'Geo Destination',
    summary: 'Geo summary',
    location,
  });
  const attraction = await Attraction.create({
    attractionName: 'Geo Attraction',
    location,
  });
  const tour = await Tour.create({
    name: 'Geo Tour Name',
    duration: 1,
    maxGroupSize: 1,
    difficulty: 'easy',
    price: 10,
    description: 'Geo tour',
    startDates: [new Date('2027-01-01')],
    location,
  });
  await Tour.create({
    name: 'Secret Geo Tour Name',
    duration: 1,
    maxGroupSize: 1,
    difficulty: 'easy',
    price: 10,
    description: 'Secret geo tour',
    startDates: [new Date('2027-01-01')],
    location,
    secretTour: true,
  });

  return { destination, attraction, tour };
};

describe('Geospatial routes', () => {
  test('should resolve GeoJSON coordinates in longitude,latitude order', async () => {
    await createPlaces();

    const attraction = await request(app)
      .get(`/v1/attractions/attractions-within/50/center/${center}/unit/km`)
      .expect(httpStatus.OK);
    expect(attraction.body.results).toBe(1);
    expect(attraction.body.attraction[0].attractionName).toBe('Geo Attraction');

    const tour = await request(app).get(`/v1/tours/tours-within/50/center/${center}/unit/km`).expect(httpStatus.OK);
    expect(tour.body.results).toBe(1);
    expect(tour.body.tours[0].name).toBe('Geo Tour Name');

    const destination = await request(app)
      .get(`/v1/destinations/destinations-within/50/center/${center}/unit/km`)
      .expect(httpStatus.OK);
    expect(destination.body.results).toBe(1);
  });

  test('should return distances without leaking secret tours', async () => {
    await createPlaces();

    const tours = await request(app).get(`/v1/tours/distances/${center}/unit/km`).expect(httpStatus.OK);
    expect(tours.body.distance).toHaveLength(1);
    expect(tours.body.distance[0].name).toBe('Geo Tour Name');
    expect(tours.body.distance[0].distance).toEqual(expect.any(Number));

    await request(app).get(`/v1/attractions/distances/${center}/unit/km`).expect(httpStatus.OK);
    await request(app).get(`/v1/destinations/distances/${center}/unit/km`).expect(httpStatus.OK);
  });

  test('should reject malformed coordinates, units, and distances', async () => {
    await request(app).get('/v1/attractions/distances/not-a-coordinate/unit/km').expect(httpStatus.BAD_REQUEST);
    await request(app).get(`/v1/tours/distances/${center}/unit/lightyear`).expect(httpStatus.BAD_REQUEST);
    await request(app).get(`/v1/destinations/destinations-within/0/center/${center}/unit/km`).expect(httpStatus.BAD_REQUEST);
    await request(app).get('/v1/tours/distances/200,31.05/unit/km').expect(httpStatus.BAD_REQUEST);
  });
});
