const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const config = require('../../src/config/config');
const setupTestDB = require('../utils/setupTestDB');
const { Destination, MediaAsset, Tour } = require('../../src/models');
const uploadService = require('../../src/services/upload.service');
const { insertUsers, admin, userOne } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const uploadedAsset = (key = 'cover') => ({
  path: `https://res.cloudinary.com/demo/image/upload/${key}.png`,
  url: `https://res.cloudinary.com/demo/image/upload/${key}.png`,
  filename: `media/${key}`,
  publicId: `media/${key}`,
  bytes: 2048,
  format: 'png',
  width: 1200,
  height: 800,
});

const createTargets = async () => {
  const destination = await Destination.create({
    name: 'Victoria Falls',
    summary: 'Mosi-oa-Tunya',
    location: { type: 'Point', coordinates: [25.85, -17.92] },
  });
  const tour = await Tour.create({
    name: 'Victoria Falls Tour',
    duration: 2,
    maxGroupSize: 5,
    difficulty: 'easy',
    price: 100,
    description: 'A tour with reusable media.',
    startDates: [new Date('2026-03-01')],
    currency: 'USD',
  });
  return { destination, tour };
};

const uploadMedia = (token, key = 'cover') =>
  request(app)
    .post('/v1/admin/media')
    .set('Authorization', `Bearer ${token}`)
    .field('altText', 'Cover image')
    .field('tags', JSON.stringify(['hero']))
    .attach('file', Buffer.from('fake-image-bytes'), { filename: `${key}.png`, contentType: 'image/png' });

const attachMedia = (assetId, body, token = adminAccessToken) =>
  request(app).post(`/v1/admin/media/${assetId}/attach`).set('Authorization', `Bearer ${token}`).send(body);

describe('Media references and cleanup', () => {
  let uploadBuffer;
  let destroyAsset;

  beforeEach(async () => {
    await insertUsers([admin, userOne]);
    uploadBuffer = jest.spyOn(uploadService, 'uploadBuffer').mockResolvedValue(uploadedAsset());
    destroyAsset = jest.spyOn(uploadService, 'destroyAsset').mockResolvedValue({ result: 'ok' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('uploads, reuses, detaches, and cleans up an orphaned asset', async () => {
    const { destination, tour } = await createTargets();
    const uploaded = await uploadMedia(adminAccessToken).expect(httpStatus.CREATED);
    expect(uploaded.body.asset).toMatchObject({
      publicId: 'media/cover',
      altText: 'Cover image',
      tags: ['hero'],
      referenceCount: 0,
      status: 'orphaned',
    });
    const assetId = uploaded.body.asset.id;
    expect(uploadBuffer).toHaveBeenCalledTimes(1);

    const destinationLink = await attachMedia(assetId, {
      resourceType: 'destination',
      resourceId: destination._id.toHexString(),
      field: 'cover',
    }).expect(httpStatus.OK);
    expect(destinationLink.body.asset).toMatchObject({ referenceCount: 1, status: 'active' });
    expect((await Destination.findById(destination._id)).cover.publicId).toBe('media/cover');

    await attachMedia(assetId, {
      resourceType: 'tour',
      resourceId: tour._id.toHexString(),
      field: 'mainImage',
    }).expect(httpStatus.OK);
    expect((await Tour.findById(tour._id)).mainImage.publicId).toBe('media/cover');

    const detail = await request(app)
      .get(`/v1/admin/media/${assetId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(detail.body.asset).toMatchObject({ referenceCount: 2, status: 'active' });
    expect(detail.body.asset.references).toHaveLength(2);

    await request(app)
      .delete(`/v1/admin/media/${assetId}/references/${destinationLink.body.reference.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const destinationAfterDetach = await Destination.findById(destination._id);
    expect(destinationAfterDetach.cover && destinationAfterDetach.cover.publicId).toBeUndefined();
    const tourLink = await request(app)
      .get(`/v1/admin/media/${assetId}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(tourLink.body.asset).toMatchObject({ referenceCount: 1, status: 'active' });

    await request(app)
      .delete(`/v1/admin/media/${assetId}/references/${tourLink.body.asset.references[0].id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    const orphaned = await MediaAsset.findById(assetId);
    expect(orphaned.orphanedAt).toBeTruthy();

    const old = new Date(Date.now() - (config.media.orphanGraceHours + 1) * 60 * 60 * 1000);
    await MediaAsset.collection.updateOne({ _id: orphaned._id }, { $set: { orphanedAt: old } });
    const dryRun = await request(app)
      .post('/v1/admin/media/cleanup')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ dryRun: true })
      .expect(httpStatus.OK);
    expect(dryRun.body.cleanup).toMatchObject({ dryRun: true, scanned: 1, deletedCount: 0 });
    expect(destroyAsset).not.toHaveBeenCalled();

    const cleanup = await request(app)
      .post('/v1/admin/media/cleanup')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ dryRun: false })
      .expect(httpStatus.OK);
    expect(cleanup.body.cleanup).toMatchObject({ dryRun: false, deletedCount: 1 });
    expect(destroyAsset).toHaveBeenCalledWith('media/cover');
    expect((await MediaAsset.findById(assetId)).deletedAt).toBeInstanceOf(Date);
  });

  test('replaces a single-field reference and refuses to delete an in-use asset', async () => {
    const { destination } = await createTargets();
    uploadBuffer.mockResolvedValueOnce(uploadedAsset('first')).mockResolvedValueOnce(uploadedAsset('second'));
    const first = await uploadMedia(adminAccessToken, 'first').expect(httpStatus.CREATED);
    const second = await uploadMedia(adminAccessToken, 'second').expect(httpStatus.CREATED);
    await attachMedia(first.body.asset.id, {
      resourceType: 'destination',
      resourceId: destination._id.toHexString(),
      field: 'cover',
    }).expect(httpStatus.OK);
    await attachMedia(second.body.asset.id, {
      resourceType: 'destination',
      resourceId: destination._id.toHexString(),
      field: 'cover',
    }).expect(httpStatus.OK);

    expect((await Destination.findById(destination._id)).cover.publicId).toBe('media/second');
    expect((await MediaAsset.findById(first.body.asset.id)).orphanedAt).toBeTruthy();
    const inUse = await request(app)
      .delete(`/v1/admin/media/${second.body.asset.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.CONFLICT);
    expect(inUse.body.errorCode).toBe('MEDIA_ASSET_IN_USE');

    await request(app)
      .delete(`/v1/admin/media/${first.body.asset.id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(destroyAsset).toHaveBeenCalledWith('media/first');
  });

  test('lists media with filters and requires permissions', async () => {
    await uploadMedia(adminAccessToken).expect(httpStatus.CREATED);
    const list = await request(app)
      .get('/v1/admin/media')
      .query({ tag: 'hero', status: 'orphaned' })
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(list.body.assets.totalResults).toBe(1);
    expect(list.body.assets.results[0]).toMatchObject({ referenceCount: 0, status: 'orphaned' });

    await request(app)
      .get('/v1/admin/media')
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.FORBIDDEN);
  });
});
