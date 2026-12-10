const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { admin, userOne, insertUsers } = require('../fixtures/user.fixture');
const uploadService = require('../../src/services/upload.service');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const validDestination = {
  name: 'Victoria Falls',
  summary: 'The Smoke That Thunders',
  description: 'A waterfall on the Zambezi',
  keywords: ['waterfall', 'nature'],
  location: { type: 'Point', coordinates: [25.852, -17.924] },
};

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
  'base64'
);

const createDestination = (token, body) =>
  request(app).post('/v1/destinations').set('Authorization', `Bearer ${token}`).send(body);

describe('Destination routes', () => {
  describe('POST /v1/destinations', () => {
    test('should create a destination with a GeoJSON location', async () => {
      await insertUsers([admin]);

      const res = await createDestination(adminAccessToken, {
        ...validDestination,
        touristType: 'nature',
      }).expect(httpStatus.CREATED);

      expect(res.body.name).toBe('Victoria Falls');
      expect(res.body.location).toEqual({ type: 'Point', coordinates: [25.852, -17.924] });
      expect(res.body).not.toHaveProperty('touristType');
    });

    test('should return 400 when location is missing', async () => {
      await insertUsers([admin]);
      const { location, ...withoutLocation } = validDestination;

      await createDestination(adminAccessToken, withoutLocation).expect(httpStatus.BAD_REQUEST);
    });

    test('should reject the old destinationLocation field name', async () => {
      await insertUsers([admin]);
      const { location, ...withoutLocation } = validDestination;

      await createDestination(adminAccessToken, {
        ...withoutLocation,
        destinationLocation: location,
      }).expect(httpStatus.BAD_REQUEST);
    });

    test('should accept multipart fields without a file', async () => {
      await insertUsers([admin]);

      const res = await request(app)
        .post('/v1/destinations')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('name', 'Multipart Destination')
        .field('summary', 'A multipart summary')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .expect(httpStatus.CREATED);

      expect(res.body.name).toBe('Multipart Destination');
      expect(res.body.location.coordinates).toEqual([31.05, -17.83]);
    });

    test('should upload a destination cover with the cover transformation', async () => {
      await insertUsers([admin]);
      const upload = jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue({
        path: 'https://res.cloudinary.com/demo/image/upload/tourism/destinations/cover.png',
        url: 'https://res.cloudinary.com/demo/image/upload/tourism/destinations/cover.png',
        filename: 'tourism/destinations/cover',
        publicId: 'tourism/destinations/cover',
      });

      const res = await request(app)
        .post('/v1/destinations')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('name', 'Uploaded Destination')
        .field('summary', 'Summary')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .attach('cover', png, 'cover.png')
        .expect(httpStatus.CREATED);

      expect(res.body.cover.publicId).toBe('tourism/destinations/cover');
      expect(upload).toHaveBeenCalledWith(
        expect.objectContaining({ fieldname: 'cover' }),
        expect.objectContaining({
          folder: 'tourism/destinations',
          transformation: uploadService.TRANSFORMATIONS.cover,
        })
      );
    });

    test('should return 403 for a non-admin', async () => {
      await insertUsers([userOne]);

      await createDestination(userOneAccessToken, validDestination).expect(httpStatus.FORBIDDEN);
    });
  });

  describe('PATCH /v1/destinations/:destinationId', () => {
    test('should update the summary and location', async () => {
      await insertUsers([admin]);
      const created = await createDestination(adminAccessToken, validDestination).expect(httpStatus.CREATED);

      const res = await request(app)
        .patch(`/v1/destinations/${created.body.id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({ summary: 'Updated summary', location: { type: 'Point', coordinates: [25.9, -17.9] } })
        .expect(httpStatus.OK);

      expect(res.body.destination.summary).toBe('Updated summary');
      expect(res.body.destination.location.coordinates).toEqual([25.9, -17.9]);
    });
  });
});
