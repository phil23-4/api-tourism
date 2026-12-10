const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction } = require('../../src/models');
const { admin, userOne, insertUsers } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const validAttraction = {
  attractionName: 'Great Zimbabwe Ruins',
  category: 'historical',
  summary: 'Ancient stone city',
  location: { type: 'Point', coordinates: [30.933, -20.267] },
  highlightSpots: [{ name: 'Great Enclosure', coordinates: [30.933, -20.267], description: 'Stone walls' }],
  isAccessibleForFree: false,
};

const createAttraction = (token, body) =>
  request(app).post('/v1/attractions').set('Authorization', `Bearer ${token}`).send(body);

describe('Attraction routes', () => {
  describe('POST /v1/attractions', () => {
    test('should create an attraction from JSON and keep location/highlight data', async () => {
      await insertUsers([admin]);

      const res = await createAttraction(adminAccessToken, { ...validAttraction, role: 'admin' }).expect(httpStatus.CREATED);

      expect(res.body.status).toBe('success');
      expect(res.body.attraction).toMatchObject({
        attractionName: validAttraction.attractionName,
        category: 'historical',
        location: { type: 'Point', coordinates: [30.933, -20.267] },
      });
      expect(res.body.attraction.highlightSpots[0].description).toBe('Stone walls');
      expect(res.body.attraction).not.toHaveProperty('role');

      const dbAttraction = await Attraction.findById(res.body.attraction.id);
      expect(dbAttraction.location.coordinates).toEqual([30.933, -20.267]);
    });

    test('should parse JSON multipart fields and coerce booleans', async () => {
      await insertUsers([admin]);

      const res = await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Multipart Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .field(
          'highlightSpots',
          JSON.stringify([{ name: 'Viewpoint', coordinates: [31.05, -17.83], description: 'A view' }])
        )
        .field('isAccessibleForFree', 'true')
        .field('role', 'admin')
        .expect(httpStatus.CREATED);

      expect(res.body.attraction.location.coordinates).toEqual([31.05, -17.83]);
      expect(res.body.attraction.highlightSpots[0]).toMatchObject({ name: 'Viewpoint', description: 'A view' });
      expect(res.body.attraction.isAccessibleForFree).toBe(true);
      expect(res.body.attraction).not.toHaveProperty('role');
    });

    test('should return 400 when the name is missing', async () => {
      await insertUsers([admin]);

      await createAttraction(adminAccessToken, { location: validAttraction.location }).expect(httpStatus.BAD_REQUEST);
    });

    test('should return 400 for invalid coordinates', async () => {
      await insertUsers([admin]);

      await createAttraction(adminAccessToken, {
        ...validAttraction,
        location: { type: 'Point', coordinates: [30.933] },
      }).expect(httpStatus.BAD_REQUEST);
    });

    test('should return 403 for a non-admin', async () => {
      await insertUsers([userOne]);

      await createAttraction(userOneAccessToken, validAttraction).expect(httpStatus.FORBIDDEN);
    });
  });

  describe('PATCH /v1/attractions/:attractionId', () => {
    test('should update highlight spots without the old Joi.string crash', async () => {
      await insertUsers([admin]);
      const created = await createAttraction(adminAccessToken, validAttraction).expect(httpStatus.CREATED);

      const res = await request(app)
        .patch(`/v1/attractions/${created.body.attraction.id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({
          summary: 'Updated summary',
          highlightSpots: [{ coordinates: [30.933, -20.267], description: 'Updated description' }],
        })
        .expect(httpStatus.OK);

      expect(res.body.data.summary).toBe('Updated summary');
      expect(res.body.data.highlightSpots[0].description).toBe('Updated description');
    });
  });
});
