const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Attraction, AuditEvent, Destination, Profile, RestoreRequest, Review, Tour, User } = require('../../src/models');
const { admin, userOne, userTwo, insertUsers } = require('../fixtures/user.fixture');
const { adminAccessToken, userOneAccessToken, userTwoAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const location = { type: 'Point', coordinates: [31.05, -17.83] };

const seedCascade = async () => {
  const destination = await Destination.create({
    name: 'Cascade Destination',
    summary: 'Cascade summary',
    location,
    createdBy: userOne._id,
  });
  const attraction = await Attraction.create({
    attractionName: 'Cascade Attraction',
    location,
    destination: destination._id,
    createdBy: userOne._id,
    ratingsAverage: 4.5,
  });
  const tour = await Tour.create({
    name: 'Cascade Tour Name',
    duration: 1,
    maxGroupSize: 1,
    difficulty: 'easy',
    price: 100,
    description: 'Cascade tour',
    attraction: attraction._id,
    createdBy: userOne._id,
    ratingsAverage: 4.5,
  });
  const review = await Review.create({
    review: 'A cascade review',
    rating: 5,
    tour: tour._id,
    user: userOne._id,
    createdBy: userOne._id,
  });
  return { destination, attraction, tour, review };
};

const createRestoreRequest = (token, body) =>
  request(app).post('/v1/restore-requests').set('Authorization', `Bearer ${token}`).send(body);

describe('Soft delete and restore', () => {
  test('deletes a destination subtree leaf-up and audits each child', async () => {
    await insertUsers([admin, userOne]);
    const { destination, attraction, tour, review } = await seedCascade();

    await request(app)
      .delete(`/v1/destinations/${destination._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    expect(await Destination.findById(destination._id)).toBeNull();
    expect(await Attraction.findById(attraction._id)).toBeNull();
    expect(await Tour.findById(tour._id)).toBeNull();
    expect(await Review.findById(review._id)).toBeNull();

    const deletedDestination = await Destination.findById(destination._id).setOptions({ includeDeleted: true });
    const events = await AuditEvent.find({ batchId: deletedDestination.deletionBatchId, action: 'content.deleted' });
    expect(events).toHaveLength(4);
    expect(events.map((event) => event.resourceType).sort()).toEqual(['attraction', 'destination', 'review', 'tour']);
  });

  test('requires an owner request and admin approval to restore the batch top-down', async () => {
    await insertUsers([admin, userOne, userTwo]);
    const { destination, attraction, tour, review } = await seedCascade();

    await request(app)
      .delete(`/v1/attractions/${attraction._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    await createRestoreRequest(userTwoAccessToken, {
      resourceType: 'attraction',
      resourceId: attraction._id.toHexString(),
      reason: 'Not my resource',
    }).expect(httpStatus.FORBIDDEN);

    const created = await createRestoreRequest(userOneAccessToken, {
      resourceType: 'attraction',
      resourceId: attraction._id.toHexString(),
      reason: 'Deleted by mistake',
    }).expect(httpStatus.CREATED);

    expect(created.body.request.status).toBe('pending');

    const pending = await request(app)
      .get('/v1/restore-requests')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);
    expect(pending.body.requests).toHaveLength(1);

    await request(app)
      .patch(`/v1/restore-requests/${created.body.request._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'approved' })
      .expect(httpStatus.OK);

    expect(await Attraction.findById(attraction._id)).not.toBeNull();
    expect(await Tour.findById(tour._id)).not.toBeNull();
    expect(await Review.findById(review._id)).not.toBeNull();
    expect(await Destination.findById(destination._id)).not.toBeNull();

    const restored = await AuditEvent.find({ action: 'content.restored' });
    expect(restored.length).toBeGreaterThanOrEqual(3);
  });

  test('keeps authored reviews visible after the user is soft deleted', async () => {
    await insertUsers([admin, userOne]);
    const { review } = await seedCascade();

    await request(app)
      .delete(`/v1/users/${userOne._id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    expect(await User.findById(userOne._id)).toBeNull();
    expect(await Review.findById(review._id)).not.toBeNull();
    expect(await Profile.findOne({ user: userOne._id })).toBeNull();

    const deletedUser = await User.findById(userOne._id).select('+active').setOptions({ includeDeleted: true });
    expect(deletedUser.deletedAt).toBeInstanceOf(Date);
    expect(deletedUser.active).toBe(false);
    expect(await AuditEvent.countDocuments({ action: 'user.deleted' })).toBe(1);
  });

  test('allows an admin to restore a deleted user account', async () => {
    await insertUsers([admin, userOne]);
    await seedCascade();

    await request(app)
      .delete(`/v1/users/${userOne._id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    const created = await createRestoreRequest(adminAccessToken, {
      resourceType: 'user',
      resourceId: userOne._id.toHexString(),
      reason: 'Account restored after appeal',
    }).expect(httpStatus.CREATED);

    await request(app)
      .patch(`/v1/restore-requests/${created.body.request._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'approved' })
      .expect(httpStatus.OK);

    const restored = await User.findById(userOne._id).select('+active');
    expect(restored).not.toBeNull();
    expect(restored.active).toBe(true);
  });

  test('blocks restoring a child while its parent is deleted', async () => {
    await insertUsers([admin, userOne]);
    const { destination, attraction } = await seedCascade();

    await request(app)
      .delete(`/v1/destinations/${destination._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    const created = await createRestoreRequest(userOneAccessToken, {
      resourceType: 'attraction',
      resourceId: attraction._id.toHexString(),
      reason: 'Restore child',
    }).expect(httpStatus.CREATED);

    await request(app)
      .patch(`/v1/restore-requests/${created.body.request._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'approved' })
      .expect(httpStatus.CONFLICT);
  });

  test('does not allow reuse of a soft-deleted unique key', async () => {
    await insertUsers([admin, userOne]);
    const { attraction } = await seedCascade();

    await request(app)
      .delete(`/v1/attractions/${attraction._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    await request(app)
      .post('/v1/attractions')
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ attractionName: attraction.attractionName, location })
      .expect(httpStatus.CONFLICT);
  });

  test('soft deletes and restores a profile with the owner link', async () => {
    await insertUsers([admin, userOne]);
    const profile = await Profile.create({ user: userOne._id, createdBy: userOne._id });
    await User.updateOne({ _id: userOne._id }, { $set: { profile: profile._id } });

    await request(app)
      .delete(`/v1/profiles/${profile._id}`)
      .set('Authorization', `Bearer ${userOneAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    expect(await Profile.findById(profile._id)).toBeNull();
    const rawUser = await User.collection.findOne({ _id: userOne._id });
    expect(rawUser.profile).toBeUndefined();

    const created = await createRestoreRequest(userOneAccessToken, {
      resourceType: 'profile',
      resourceId: profile._id.toHexString(),
      reason: 'Deleted by mistake',
    }).expect(httpStatus.CREATED);

    await request(app)
      .patch(`/v1/restore-requests/${created.body.request._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .send({ status: 'approved' })
      .expect(httpStatus.OK);

    expect(await Profile.findById(profile._id)).not.toBeNull();
    const restoredUser = await User.findById(userOne._id);
    expect(restoredUser.profile._id.toString()).toBe(profile._id.toHexString());
  });

  test('blocks purge while a restore request is pending and purges after retention', async () => {
    await insertUsers([admin, userOne]);
    const { attraction } = await seedCascade();

    await request(app)
      .delete(`/v1/attractions/${attraction._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.NO_CONTENT);

    const created = await createRestoreRequest(userOneAccessToken, {
      resourceType: 'attraction',
      resourceId: attraction._id.toHexString(),
      reason: 'Please restore',
    }).expect(httpStatus.CREATED);

    await Attraction.updateOne({ _id: attraction._id }, { $set: { deletedAt: new Date(Date.now() - 91 * 86400000) } });

    await request(app)
      .delete(`/v1/restore-requests/purge/attraction/${attraction._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.CONFLICT);

    await RestoreRequest.deleteOne({ _id: created.body.request._id });

    await request(app)
      .delete(`/v1/restore-requests/purge/attraction/${attraction._id}`)
      .set('Authorization', `Bearer ${adminAccessToken}`)
      .expect(httpStatus.OK);

    expect(await Attraction.collection.findOne({ _id: attraction._id })).toBeNull();
    expect(await AuditEvent.countDocuments({ action: 'content.purged' })).toBeGreaterThan(0);
  });
});
