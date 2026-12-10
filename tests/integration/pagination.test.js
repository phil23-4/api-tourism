const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction, Profile, Tour } = require('../../src/models');
const { admin, userOne, insertUsers } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const location = { type: 'Point', coordinates: [31.05, -17.83] };

describe('Query totals and empty lists', () => {
  test('should return empty 200 lists instead of 404', async () => {
    const attractions = await request(app).get('/v1/attractions').expect(httpStatus.OK);
    expect(attractions.body.attractions).toMatchObject({ results: [], totalResults: 0, totalPages: 0 });

    const tours = await request(app).get('/v1/tours').expect(httpStatus.OK);
    expect(tours.body.tour).toMatchObject({ results: [], totalResults: 0, totalPages: 0 });

    const destinations = await request(app).get('/v1/destinations').expect(httpStatus.OK);
    expect(destinations.body.destinations).toMatchObject({ results: [], totalResults: 0, totalPages: 0 });
  });

  test('should exclude inactive users from both results and totals', async () => {
    await insertUsers([admin, { ...userOne, active: false }]);

    const res = await request(app).get('/v1/users').set('Authorization', `Bearer ${adminAccessToken}`).expect(httpStatus.OK);

    expect(res.body.users.totalResults).toBe(1);
    expect(res.body.users.results).toHaveLength(1);
    expect(res.body.users.results[0].id).toBe(admin._id.toHexString());
  });

  test('should exclude secret tours from both results and totals', async () => {
    await Tour.create({
      name: 'Visible Tour Name',
      duration: 1,
      maxGroupSize: 1,
      difficulty: 'easy',
      price: 10,
      description: 'Visible',
    });
    await Tour.create({
      name: 'Hidden Tour Name',
      duration: 1,
      maxGroupSize: 1,
      difficulty: 'easy',
      price: 10,
      description: 'Hidden',
      secretTour: true,
    });

    const res = await request(app).get('/v1/tours').expect(httpStatus.OK);

    expect(res.body.tour.totalResults).toBe(1);
    expect(res.body.tour.results).toHaveLength(1);
    expect(res.body.tour.results[0].name).toBe('Visible Tour Name');
  });
});

describe('Canonical route aliases', () => {
  test('should serve attraction and tour slug aliases', async () => {
    const attraction = await Attraction.create({ attractionName: 'Alias Attraction', location });
    const tour = await Tour.create({
      name: 'Alias Tour Name',
      duration: 1,
      maxGroupSize: 1,
      difficulty: 'easy',
      price: 10,
      description: 'Alias tour',
    });

    const attractionRes = await request(app).get(`/v1/attractions/slug/${attraction.slug}`).expect(httpStatus.OK);
    expect(attractionRes.body.attraction.id).toBe(attraction._id.toHexString());

    const tourRes = await request(app).get(`/v1/tours/slug/${tour.slug}`).expect(httpStatus.OK);
    expect(tourRes.body.tour.id).toBe(tour._id.toHexString());
  });

  test('should serve the canonical profile route', async () => {
    await insertUsers([userOne]);
    const profile = await Profile.create({ user: userOne._id, personal_info: { firstName: 'Alias' } });

    const res = await request(app)
      .get(`/v1/profiles/${profile._id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.data.id).toBe(profile._id.toHexString());
  });

  test('should serve the plural nested attraction review route', async () => {
    await insertUsers([userOne]);
    const attraction = await Attraction.create({ attractionName: 'Review Alias Attraction', location });

    const res = await request(app)
      .get(`/v1/attractions/${attraction._id}/reviews`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.OK);

    expect(res.body.review).toMatchObject({ results: [], totalResults: 0 });
  });
});
