const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Tour, Attraction, Destination } = require('../../src/models');
const { userOne } = require('../fixtures/user.fixture');

setupTestDB();

const location = { type: 'Point', coordinates: [31.05, -17.83] };

const tourBody = (overrides = {}) => ({
  name: 'Victoria Falls Adventure Tour',
  duration: 2,
  maxGroupSize: 10,
  difficulty: 'easy',
  price: 100,
  currency: 'USD',
  description: 'A discovery test tour',
  ...overrides,
});

const attractionBody = (overrides = {}) => ({
  attractionName: 'Victoria Falls Bridge',
  location,
  ...overrides,
});

const destinationBody = (overrides = {}) => ({
  name: 'Victoria Falls',
  summary: 'A discovery test destination',
  location,
  ...overrides,
});

describe('Search autocomplete', () => {
  test('returns prefix suggestions across destinations, attractions and tours', async () => {
    await Destination.create(destinationBody());
    await Attraction.create(attractionBody());
    await Tour.create(tourBody());

    const res = await request(app).get('/v1/search/autocomplete').query({ q: 'victoria', limit: 5 }).expect(httpStatus.OK);
    expect(res.body.status).toBe('success');
    expect(res.body.query).toBe('victoria');
    expect(res.body.suggestions.destinations.map((entry) => entry.name)).toContain('Victoria Falls');
    expect(res.body.suggestions.attractions.map((entry) => entry.name)).toContain('Victoria Falls Bridge');
    expect(res.body.suggestions.tours.map((entry) => entry.name)).toContain('Victoria Falls Adventure Tour');
    expect(res.body.suggestions.tours[0]).toMatchObject({ type: 'tour', slug: 'victoria-falls-adventure-tour' });
  });

  test('does not expose secret or soft-deleted content and honours the type filter', async () => {
    await Tour.create(tourBody({ name: 'Victoria Falls Secret Tour', secretTour: true }));
    await Tour.create(tourBody({ name: 'Victoria Falls Deleted Tour', deletedAt: new Date() }));
    await Destination.create(destinationBody());

    const all = await request(app).get('/v1/search/autocomplete').query({ q: 'victoria' }).expect(httpStatus.OK);
    expect(all.body.suggestions.tours).toEqual([]);
    expect(all.body.suggestions.destinations).toHaveLength(1);

    const destinationsOnly = await request(app)
      .get('/v1/search/autocomplete')
      .query({ q: 'victoria', type: 'destination' })
      .expect(httpStatus.OK);
    expect(destinationsOnly.body.suggestions.tours).toEqual([]);
    expect(destinationsOnly.body.suggestions.attractions).toEqual([]);
    expect(destinationsOnly.body.suggestions.destinations).toHaveLength(1);

    const invalid = await request(app).get('/v1/search/autocomplete').query({ q: 'v' }).expect(httpStatus.BAD_REQUEST);
    expect(invalid.body.errorCode).toBe('VALIDATION_ERROR');
  });
});

describe('Similar tours', () => {
  test('ranks tours by shared attributes and excludes secret, deleted and self matches', async () => {
    const destination = await Destination.create(destinationBody());
    const attraction = await Attraction.create(
      attractionBody({ attractionName: 'Similar Attraction', destination: destination._id })
    );
    const unrelatedAttraction = await Attraction.create(attractionBody({ attractionName: 'Unrelated Attraction' }));
    const source = await Tour.create(
      tourBody({
        name: 'Similar Source Tour',
        attraction: attraction._id,
        category: 'adventure',
        difficulty: 'easy',
        price: 100,
      })
    );
    const strong = await Tour.create(
      tourBody({
        name: 'Similar Strong Match',
        attraction: attraction._id,
        category: 'adventure',
        difficulty: 'easy',
        price: 105,
        guides: [userOne._id],
      })
    );
    await Tour.create(
      tourBody({
        name: 'Similar Category Match',
        attraction: unrelatedAttraction._id,
        category: 'adventure',
        difficulty: 'difficult',
        price: 400,
      })
    );
    await Tour.create(
      tourBody({
        name: 'Similar Secret Match',
        attraction: attraction._id,
        category: 'adventure',
        secretTour: true,
      })
    );
    await Tour.create(
      tourBody({
        name: 'Similar Deleted Match',
        attraction: attraction._id,
        category: 'adventure',
        deletedAt: new Date(),
      })
    );
    await Tour.create(
      tourBody({
        name: 'Similar Unrelated Tour',
        attraction: unrelatedAttraction._id,
        category: 'cultural',
        difficulty: 'medium',
        price: 500,
      })
    );

    const res = await request(app).get(`/v1/tours/${source._id}/similar`).query({ limit: 5 }).expect(httpStatus.OK);
    expect(res.body.status).toBe('success');
    expect(res.body.source).toMatchObject({ id: source._id.toHexString(), name: 'Similar Source Tour' });
    const names = res.body.similarTours.map((tour) => tour.name);
    expect(names).not.toContain('Similar Source Tour');
    expect(names).not.toContain('Similar Secret Match');
    expect(names).not.toContain('Similar Deleted Match');
    expect(names[0]).toBe('Similar Strong Match');
    expect(names).toContain('Similar Category Match');
    expect(res.body.similarTours[0]).toMatchObject({
      id: strong._id.toHexString(),
      matchScore: expect.any(Number),
      matchReasons: expect.arrayContaining(['same_attraction', 'same_category', 'same_difficulty', 'similar_price']),
    });
    expect(res.body.similarTours[0].matchScore).toBeGreaterThan(
      res.body.similarTours.find((tour) => tour.name === 'Similar Category Match').matchScore
    );
  });

  test('validates ids and returns 404 for unknown tours', async () => {
    await request(app).get('/v1/tours/not-an-object-id/similar').expect(httpStatus.BAD_REQUEST);
    const unknown = await request(app).get('/v1/tours/64b7f9f9f9f9f9f9f9f9f9f9/similar').expect(httpStatus.NOT_FOUND);
    expect(unknown.body.errorCode).toBe('TOUR_NOT_FOUND');
  });
});
