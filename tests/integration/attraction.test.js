const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction } = require('../../src/models');
const uploadService = require('../../src/services/upload.service');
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

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
  'base64'
);

const uploadedAsset = (key) => ({
  path: `https://res.cloudinary.com/demo/image/upload/${key}.png`,
  url: `https://res.cloudinary.com/demo/image/upload/${key}.png`,
  filename: key,
  publicId: key,
});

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

  describe('upload lifecycle', () => {
    test('should persist the uploaded main image', async () => {
      await insertUsers([admin]);
      jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue(uploadedAsset('tourism/attractions/main'));

      const res = await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Uploaded Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .attach('mainImage', png, 'main.png')
        .expect(httpStatus.CREATED);

      expect(res.body.attraction.mainImage).toMatchObject({
        url: 'https://res.cloudinary.com/demo/image/upload/tourism/attractions/main.png',
        publicId: 'tourism/attractions/main',
      });
    });

    test('should attach one uploaded image per highlight spot', async () => {
      await insertUsers([admin]);
      jest
        .spyOn(uploadService, 'uploadBuffer')
        .mockImplementation(async (file) => uploadedAsset(`tourism/attractions/${file.originalname}`));

      const res = await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Highlight Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .field(
          'highlightSpots',
          JSON.stringify([
            { name: 'First', coordinates: [31.05, -17.83], description: 'One' },
            { name: 'Second', coordinates: [31.06, -17.84], description: 'Two' },
          ])
        )
        .attach('highlightImages', png, 'first.png')
        .attach('highlightImages', png, 'second.png')
        .expect(httpStatus.CREATED);

      expect(res.body.attraction.highlightSpots[0].image[0].publicId).toBe('tourism/attractions/first.png');
      expect(res.body.attraction.highlightSpots[1].image[0].publicId).toBe('tourism/attractions/second.png');
    });

    test('should preserve highlight images on a text-only highlight update', async () => {
      await insertUsers([admin]);
      jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue(uploadedAsset('tourism/attractions/highlight-keep'));

      const created = await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Preserved Highlight Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .field('highlightSpots', JSON.stringify([{ name: 'Spot', coordinates: [31.05, -17.83], description: 'Old' }]))
        .attach('highlightImages', png, 'keep.png')
        .expect(httpStatus.CREATED);

      const res = await request(app)
        .patch(`/v1/attractions/${created.body.attraction.id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .send({
          highlightSpots: [{ name: 'Spot', coordinates: [31.05, -17.83], description: 'Updated' }],
        })
        .expect(httpStatus.OK);

      expect(res.body.data.highlightSpots[0].description).toBe('Updated');
      expect(res.body.data.highlightSpots[0].image[0].publicId).toBe('tourism/attractions/highlight-keep');
    });

    test('should reject a highlight image/spot count mismatch and clean up uploads', async () => {
      await insertUsers([admin]);
      jest
        .spyOn(uploadService, 'uploadBuffer')
        .mockImplementation(async (file) => uploadedAsset(`tourism/attractions/${file.originalname}`));
      const cleanup = jest.spyOn(uploadService, 'cleanupUploads').mockResolvedValue();

      await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Mismatched Highlights')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .field('highlightSpots', JSON.stringify([{ name: 'Only one', coordinates: [31.05, -17.83] }]))
        .attach('highlightImages', png, 'one.png')
        .attach('highlightImages', png, 'two.png')
        .expect(httpStatus.BAD_REQUEST);

      expect(cleanup).toHaveBeenCalledWith([
        expect.objectContaining({ publicId: 'tourism/attractions/one.png' }),
        expect.objectContaining({ publicId: 'tourism/attractions/two.png' }),
      ]);
    });

    test('should allow an image-only update with no text body fields', async () => {
      await insertUsers([admin]);
      jest
        .spyOn(uploadService, 'uploadBuffer')
        .mockResolvedValueOnce(uploadedAsset('tourism/attractions/before'))
        .mockResolvedValueOnce(uploadedAsset('tourism/attractions/after'));
      jest.spyOn(uploadService, 'removeReplacedAssets').mockResolvedValue();

      const created = await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Image Only Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .attach('mainImage', png, 'before.png')
        .expect(httpStatus.CREATED);

      const res = await request(app)
        .patch(`/v1/attractions/${created.body.attraction.id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .attach('mainImage', png, 'after.png')
        .expect(httpStatus.OK);

      expect(res.body.data.mainImage.publicId).toBe('tourism/attractions/after');
    });

    test('should remove the old image after a replacement', async () => {
      await insertUsers([admin]);
      const upload = jest
        .spyOn(uploadService, 'uploadBuffer')
        .mockResolvedValueOnce(uploadedAsset('tourism/attractions/old'))
        .mockResolvedValueOnce(uploadedAsset('tourism/attractions/new'));
      const replace = jest.spyOn(uploadService, 'removeReplacedAssets').mockResolvedValue();

      const created = await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Replacement Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .attach('mainImage', png, 'old.png')
        .expect(httpStatus.CREATED);

      await request(app)
        .patch(`/v1/attractions/${created.body.attraction.id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('summary', 'New image')
        .attach('mainImage', png, 'new.png')
        .expect(httpStatus.OK);

      expect(upload).toHaveBeenCalledTimes(2);
      expect(replace).toHaveBeenCalledWith(
        [{ publicId: 'tourism/attractions/old', url: expect.any(String) }],
        [{ publicId: 'tourism/attractions/new', url: expect.any(String) }]
      );
    });

    test('should soft delete the attraction and retain its assets', async () => {
      await insertUsers([admin]);
      jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue(uploadedAsset('tourism/attractions/delete-me'));
      const remove = jest.spyOn(uploadService, 'removeDocumentAssets').mockResolvedValue();

      const created = await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Deletable Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .attach('mainImage', png, 'delete.png')
        .expect(httpStatus.CREATED);

      await request(app)
        .delete(`/v1/attractions/${created.body.attraction.id}`)
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .expect(httpStatus.NO_CONTENT);

      expect(remove).not.toHaveBeenCalled();
      expect(await Attraction.findById(created.body.attraction.id)).toBeNull();
      const raw = await Attraction.findById(created.body.attraction.id).setOptions({ includeDeleted: true });
      expect(raw.deletedAt).toBeInstanceOf(Date);
      expect(raw.mainImage.publicId).toBe('tourism/attractions/delete-me');
    });

    test('should reject non-image uploads before Cloudinary', async () => {
      await insertUsers([admin]);
      const upload = jest.spyOn(uploadService, 'uploadBuffer');

      await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Bad File Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .attach('mainImage', Buffer.from('not an image'), 'bad.txt')
        .expect(httpStatus.UNSUPPORTED_MEDIA_TYPE);

      expect(upload).not.toHaveBeenCalled();
    });

    test('should compensate the upload when the database write fails', async () => {
      await insertUsers([admin]);
      await Attraction.create({
        attractionName: 'Duplicate Attraction',
        location: { type: 'Point', coordinates: [31.05, -17.83] },
      });
      jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue(uploadedAsset('tourism/attractions/orphan'));
      const cleanup = jest.spyOn(uploadService, 'cleanupUploads').mockResolvedValue();

      await request(app)
        .post('/v1/attractions')
        .set('Authorization', `Bearer ${adminAccessToken}`)
        .field('attractionName', 'Duplicate Attraction')
        .field('location', JSON.stringify({ type: 'Point', coordinates: [31.05, -17.83] }))
        .attach('mainImage', png, 'orphan.png')
        .expect(httpStatus.CONFLICT);

      expect(cleanup).toHaveBeenCalledWith([expect.objectContaining({ publicId: 'tourism/attractions/orphan' })]);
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
