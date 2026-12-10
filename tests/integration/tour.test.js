const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction, Tour } = require('../../src/models');
const { admin, userOne, insertUsers } = require('../fixtures/user.fixture');
const { adminAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const createAttraction = () =>
  Attraction.create({
    attractionName: 'Tour Test Attraction',
    location: { type: 'Point', coordinates: [31.05, -17.83] },
  });

const validTour = () => ({
  name: 'A valid test tour name',
  duration: 5,
  maxGroupSize: 10,
  difficulty: 'easy',
  price: 100,
  description: 'A tour description',
  startDates: ['2027-01-01'],
  locations: [{ type: 'Point', coordinates: [31.05, -17.83], description: 'Start', day: 1 }],
  guides: [userOne._id.toHexString()],
});

describe('Tour routes', () => {
  describe('POST /v1/attractions/:attractionId/tours', () => {
    test('should parse JSON multipart fields and create the tour', async () => {
      await insertUsers([admin, userOne]);
      const attraction = await createAttraction();

      const res = await request(app)
        .post(`/v1/attractions/${attraction._id}/tours`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('name', 'A multipart tour name')
        .field('duration', '5')
        .field('maxGroupSize', '10')
        .field('difficulty', 'easy')
        .field('price', '100')
        .field('description', 'A tour description')
        .field('startDates', JSON.stringify(['2027-01-01']))
        .field('locations', JSON.stringify([{ type: 'Point', coordinates: [31.05, -17.83], description: 'Start', day: 1 }]))
        .field('guides', JSON.stringify([userOne._id.toHexString()]))
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83], description: 'Start', day: 1 }))
        .expect(httpStatus.CREATED);

      expect(res.body.status).toBe('success');
      expect(res.body.tour).toMatchObject({
        name: 'A multipart tour name',
        duration: 5,
        maxGroupSize: 10,
        difficulty: 'easy',
        price: 100,
        attraction: attraction._id.toHexString(),
      });
      expect(res.body.tour.locations[0].coordinates).toEqual([31.05, -17.83]);
    });

    test('should return 400 when a required multipart field is missing', async () => {
      await insertUsers([admin, userOne]);
      const attraction = await createAttraction();

      await request(app)
        .post(`/v1/attractions/${attraction._id}/tours`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('name', 'A missing price tour')
        .field('duration', '5')
        .field('maxGroupSize', '10')
        .field('difficulty', 'easy')
        .field('description', 'A tour description')
        .field('startDates', JSON.stringify(['2027-01-01']))
        .field('locations', JSON.stringify([{ coordinates: [31.05, -17.83], description: 'Start', day: 1 }]))
        .field('guides', JSON.stringify([userOne._id.toHexString()]))
        .expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 when the difficulty is invalid', async () => {
      await insertUsers([admin, userOne]);
      const attraction = await createAttraction();

      await request(app)
        .post(`/v1/attractions/${attraction._id}/tours`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ ...validTour(), difficulty: 'extreme' })
        .expect(httpStatus.BAD_REQUEST);
    });
  });

  describe('POST /v1/tours', () => {
    test('should return 400 when neither a param nor body attraction is supplied', async () => {
      await insertUsers([admin, userOne]);

      await request(app)
        .post('/v1/tours')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send(validTour())
        .expect(httpStatus.BAD_REQUEST);
    });
  });

  describe('GET /v1/tours', () => {
    test('should accept the documented sortBy=field:desc format', async () => {
      await Tour.create({
        name: 'A sortable test tour',
        duration: 1,
        maxGroupSize: 1,
        difficulty: 'easy',
        price: 100,
        description: 'A tour description',
      });

      const res = await request(app).get('/v1/tours').query({ sortBy: 'price:desc' }).expect(httpStatus.OK);

      expect(res.body.tour.results).toHaveLength(1);
    });

    test('should apply a ratingsAverage range filter', async () => {
      await Tour.create({
        name: 'High Rating Tour',
        duration: 1,
        maxGroupSize: 1,
        difficulty: 'easy',
        price: 100,
        description: 'High',
        ratingsAverage: 4.8,
      });
      await Tour.create({
        name: 'Lower Rating Tour',
        duration: 1,
        maxGroupSize: 1,
        difficulty: 'easy',
        price: 100,
        description: 'Lower',
        ratingsAverage: 4.6,
      });

      const res = await request(app).get('/v1/tours').query({ 'ratingsAverage[gte]': 4.7 }).expect(httpStatus.OK);

      expect(res.body.tour.totalResults).toBe(1);
      expect(res.body.tour.results[0].name).toBe('High Rating Tour');
    });

    test('should reject an unknown sort field', async () => {
      await request(app).get('/v1/tours').query({ sortBy: 'secretTour:desc' }).expect(httpStatus.BAD_REQUEST);
    });
  });
});
