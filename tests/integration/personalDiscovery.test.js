const request = require('supertest');
const httpStatus = require('http-status');
const app = require('../../src/app');
const setupTestDB = require('../utils/setupTestDB');
const { Tour, Attraction, Destination } = require('../../src/models');
const { insertUsers, userOne, userTwo } = require('../fixtures/user.fixture');
const { userOneAccessToken, userTwoAccessToken } = require('../fixtures/token.fixture');

setupTestDB();

const location = { type: 'Point', coordinates: [31.05, -17.83] };

const createTargets = async () => {
  const destination = await Destination.create({ name: 'Lists Destination', summary: 'Destination summary', location });
  const attraction = await Attraction.create({ attractionName: 'Lists Attraction', location });
  const tour = await Tour.create({
    name: 'Lists Favourite Tour',
    duration: 1,
    maxGroupSize: 1,
    difficulty: 'easy',
    price: 50,
    description: 'A target tour for favourites',
    attraction: attraction._id,
  });
  const secretTour = await Tour.create({
    name: 'Lists Secret Target Tour',
    duration: 1,
    maxGroupSize: 1,
    difficulty: 'easy',
    price: 50,
    description: 'A secret tour that cannot be saved',
    secretTour: true,
  });
  return { destination, attraction, tour, secretTour };
};

describe('Favourites', () => {
  test('adds, lists and removes targets idempotently per user', async () => {
    await insertUsers([userOne, userTwo]);
    const { tour, secretTour } = await createTargets();
    const authHeader = { Authorization: `Bearer ${userOneAccessToken}` };

    const created = await request(app)
      .post('/v1/users/me/favourites')
      .set(authHeader)
      .send({ targetType: 'tour', targetId: tour._id.toHexString() })
      .expect(httpStatus.CREATED);
    expect(created.body.favourite).toMatchObject({
      targetType: 'tour',
      targetId: tour._id.toHexString(),
      target: expect.objectContaining({ id: tour._id.toHexString(), name: 'Lists Favourite Tour' }),
    });

    const repeated = await request(app)
      .post('/v1/users/me/favourites')
      .set(authHeader)
      .send({ targetType: 'tour', targetId: tour._id.toHexString() })
      .expect(httpStatus.OK);
    expect(repeated.body.favourite.id).toBe(created.body.favourite.id);

    const list = await request(app).get('/v1/users/me/favourites').set(authHeader).expect(httpStatus.OK);
    expect(list.body.favourites.totalResults).toBe(1);
    expect(list.body.favourites.results[0].target.name).toBe('Lists Favourite Tour');

    const otherUser = await request(app)
      .get('/v1/users/me/favourites')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.OK);
    expect(otherUser.body.favourites.results).toEqual([]);

    await request(app)
      .delete(`/v1/users/me/favourites/tour/${tour._id}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NO_CONTENT);
    const stillThere = await request(app).get('/v1/users/me/favourites').set(authHeader).expect(httpStatus.OK);
    expect(stillThere.body.favourites.results).toHaveLength(1);

    await request(app).delete(`/v1/users/me/favourites/tour/${tour._id}`).set(authHeader).expect(httpStatus.NO_CONTENT);
    const empty = await request(app).get('/v1/users/me/favourites').set(authHeader).expect(httpStatus.OK);
    expect(empty.body.favourites.results).toEqual([]);

    const hidden = await request(app)
      .post('/v1/users/me/favourites')
      .set(authHeader)
      .send({ targetType: 'tour', targetId: secretTour._id.toHexString() })
      .expect(httpStatus.NOT_FOUND);
    expect(hidden.body.errorCode).toBe('TARGET_NOT_FOUND');

    await request(app).get('/v1/users/me/favourites').expect(httpStatus.UNAUTHORIZED);
  });
});

describe('Wishlists', () => {
  test('supports CRUD, item add/remove, notes, ownership and duplicate-name protection', async () => {
    await insertUsers([userOne, userTwo]);
    const { attraction, destination } = await createTargets();
    const authHeader = { Authorization: `Bearer ${userOneAccessToken}` };

    const created = await request(app)
      .post('/v1/users/me/wishlists')
      .set(authHeader)
      .send({ name: 'Zimbabwe Trip', description: 'Saved ideas' })
      .expect(httpStatus.CREATED);
    const wishlistId = created.body.wishlist.id;
    expect(created.body.wishlist).toMatchObject({ name: 'Zimbabwe Trip', itemCount: 0, items: [] });

    const duplicate = await request(app)
      .post('/v1/users/me/wishlists')
      .set(authHeader)
      .send({ name: ' zimbabwe   trip ' })
      .expect(httpStatus.CONFLICT);
    expect(duplicate.body.errorCode).toBe('WISHLIST_NAME_TAKEN');

    const added = await request(app)
      .post(`/v1/users/me/wishlists/${wishlistId}/items`)
      .set(authHeader)
      .send({ targetType: 'attraction', targetId: attraction._id.toHexString(), note: 'See it at sunset' })
      .expect(httpStatus.OK);
    expect(added.body.wishlist.items).toHaveLength(1);
    expect(added.body.wishlist.items[0]).toMatchObject({
      targetType: 'attraction',
      targetId: attraction._id.toHexString(),
      note: 'See it at sunset',
      available: true,
      target: expect.objectContaining({ name: 'Lists Attraction' }),
    });

    const repeated = await request(app)
      .post(`/v1/users/me/wishlists/${wishlistId}/items`)
      .set(authHeader)
      .send({ targetType: 'attraction', targetId: attraction._id.toHexString(), note: 'Updated note' })
      .expect(httpStatus.OK);
    expect(repeated.body.wishlist.items).toHaveLength(1);
    expect(repeated.body.wishlist.items[0].note).toBe('Updated note');

    const withDestination = await request(app)
      .post(`/v1/users/me/wishlists/${wishlistId}/items`)
      .set(authHeader)
      .send({ targetType: 'destination', targetId: destination._id.toHexString() })
      .expect(httpStatus.OK);
    expect(withDestination.body.wishlist.itemCount).toBe(2);

    const renamed = await request(app)
      .patch(`/v1/users/me/wishlists/${wishlistId}`)
      .set(authHeader)
      .send({ name: 'Zimbabwe Shortlist', description: '' })
      .expect(httpStatus.OK);
    expect(renamed.body.wishlist).toMatchObject({ name: 'Zimbabwe Shortlist', description: '' });

    const one = await request(app).get(`/v1/users/me/wishlists/${wishlistId}`).set(authHeader).expect(httpStatus.OK);
    expect(one.body.wishlist.itemCount).toBe(2);

    const otherUser = await request(app)
      .get(`/v1/users/me/wishlists/${wishlistId}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);
    expect(otherUser.body.errorCode).toBe('WISHLIST_NOT_FOUND');

    const removedItem = await request(app)
      .delete(`/v1/users/me/wishlists/${wishlistId}/items/attraction/${attraction._id}`)
      .set(authHeader)
      .expect(httpStatus.OK);
    expect(removedItem.body.wishlist.itemCount).toBe(1);
    expect(removedItem.body.wishlist.items[0].targetType).toBe('destination');

    await request(app).delete(`/v1/users/me/wishlists/${wishlistId}`).set(authHeader).expect(httpStatus.NO_CONTENT);
    await request(app).get(`/v1/users/me/wishlists/${wishlistId}`).set(authHeader).expect(httpStatus.NOT_FOUND);
  });

  test('rejects missing targets before adding wishlist items', async () => {
    await insertUsers([userOne]);
    const authHeader = { Authorization: `Bearer ${userOneAccessToken}` };
    const created = await request(app)
      .post('/v1/users/me/wishlists')
      .set(authHeader)
      .send({ name: 'Broken Target List' })
      .expect(httpStatus.CREATED);
    const res = await request(app)
      .post(`/v1/users/me/wishlists/${created.body.wishlist.id}/items`)
      .set(authHeader)
      .send({ targetType: 'tour', targetId: '64b7f9f9f9f9f9f9f9f9f9f9' })
      .expect(httpStatus.NOT_FOUND);
    expect(res.body.errorCode).toBe('TARGET_NOT_FOUND');
  });
});

describe('Itineraries', () => {
  test('supports dates, ordered day items and ownership', async () => {
    await insertUsers([userOne, userTwo]);
    const { tour, attraction } = await createTargets();
    const authHeader = { Authorization: `Bearer ${userOneAccessToken}` };

    const invalidDates = await request(app)
      .post('/v1/users/me/itineraries')
      .set(authHeader)
      .send({ name: 'Backwards Trip', startDate: '2026-02-05', endDate: '2026-02-01' })
      .expect(httpStatus.BAD_REQUEST);
    expect(invalidDates.body.errorCode).toBe('ITINERARY_INVALID_DATES');

    const created = await request(app)
      .post('/v1/users/me/itineraries')
      .set(authHeader)
      .send({
        name: 'Three Day Trip',
        startDate: '2026-02-01',
        endDate: '2026-02-03',
      })
      .expect(httpStatus.CREATED);
    const itineraryId = created.body.itinerary.id;
    expect(created.body.itinerary).toMatchObject({ name: 'Three Day Trip', itemCount: 0 });

    const added = await request(app)
      .post(`/v1/users/me/itineraries/${itineraryId}/items`)
      .set(authHeader)
      .send({ targetType: 'tour', targetId: tour._id.toHexString(), day: 2, order: 1, note: 'Morning' })
      .expect(httpStatus.OK);
    expect(added.body.itinerary.items[0]).toMatchObject({
      targetType: 'tour',
      day: 2,
      order: 1,
      note: 'Morning',
      available: true,
    });

    await request(app)
      .post(`/v1/users/me/itineraries/${itineraryId}/items`)
      .set(authHeader)
      .send({ targetType: 'attraction', targetId: attraction._id.toHexString(), day: 1, order: 3 })
      .expect(httpStatus.OK);

    const outOfRange = await request(app)
      .post(`/v1/users/me/itineraries/${itineraryId}/items`)
      .set(authHeader)
      .send({ targetType: 'attraction', targetId: attraction._id.toHexString(), day: 9 })
      .expect(httpStatus.BAD_REQUEST);
    expect(outOfRange.body.errorCode).toBe('ITINERARY_INVALID_DAY');

    const updatedItem = await request(app)
      .patch(`/v1/users/me/itineraries/${itineraryId}/items/tour/${tour._id}`)
      .set(authHeader)
      .send({ day: 3, note: 'Rescheduled' })
      .expect(httpStatus.OK);
    expect(updatedItem.body.itinerary.items.find((item) => item.targetType === 'tour')).toMatchObject({
      day: 3,
      note: 'Rescheduled',
    });

    const detail = await request(app).get(`/v1/users/me/itineraries/${itineraryId}`).set(authHeader).expect(httpStatus.OK);
    expect(detail.body.itinerary.items.map((item) => item.targetType)).toEqual(['attraction', 'tour']);

    await request(app)
      .get(`/v1/users/me/itineraries/${itineraryId}`)
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.NOT_FOUND);

    const removed = await request(app)
      .delete(`/v1/users/me/itineraries/${itineraryId}/items/attraction/${attraction._id}`)
      .set(authHeader)
      .expect(httpStatus.OK);
    expect(removed.body.itinerary.itemCount).toBe(1);

    await request(app).delete(`/v1/users/me/itineraries/${itineraryId}`).set(authHeader).expect(httpStatus.NO_CONTENT);
    await request(app).get(`/v1/users/me/itineraries/${itineraryId}`).set(authHeader).expect(httpStatus.NOT_FOUND);
  });
});

describe('Recently viewed', () => {
  test('records, deduplicates, lists and clears views', async () => {
    await insertUsers([userOne, userTwo]);
    const { tour, attraction } = await createTargets();
    const authHeader = { Authorization: `Bearer ${userOneAccessToken}` };

    const first = await request(app)
      .post('/v1/users/me/recently-viewed')
      .set(authHeader)
      .send({ targetType: 'tour', targetId: tour._id.toHexString() })
      .expect(httpStatus.OK);
    expect(first.body.viewed).toMatchObject({
      targetType: 'tour',
      targetId: tour._id.toHexString(),
      target: expect.objectContaining({ name: 'Lists Favourite Tour' }),
    });
    await request(app)
      .post('/v1/users/me/recently-viewed')
      .set(authHeader)
      .send({ targetType: 'attraction', targetId: attraction._id.toHexString() })
      .expect(httpStatus.OK);
    await request(app)
      .post('/v1/users/me/recently-viewed')
      .set(authHeader)
      .send({ targetType: 'tour', targetId: tour._id.toHexString() })
      .expect(httpStatus.OK);

    const list = await request(app).get('/v1/users/me/recently-viewed').set(authHeader).expect(httpStatus.OK);
    expect(list.body.recentlyViewed).toHaveLength(2);
    expect(list.body.recentlyViewed.map((entry) => entry.targetType).sort()).toEqual(['attraction', 'tour']);

    const filtered = await request(app)
      .get('/v1/users/me/recently-viewed')
      .query({ type: 'attraction', limit: 1 })
      .set(authHeader)
      .expect(httpStatus.OK);
    expect(filtered.body.recentlyViewed).toHaveLength(1);
    expect(filtered.body.recentlyViewed[0].targetType).toBe('attraction');

    const otherUser = await request(app)
      .get('/v1/users/me/recently-viewed')
      .set('Authorization', `Bearer ${userTwoAccessToken}`)
      .expect(httpStatus.OK);
    expect(otherUser.body.recentlyViewed).toEqual([]);

    await request(app).delete(`/v1/users/me/recently-viewed/tour/${tour._id}`).set(authHeader).expect(httpStatus.NO_CONTENT);
    const remaining = await request(app).get('/v1/users/me/recently-viewed').set(authHeader).expect(httpStatus.OK);
    expect(remaining.body.recentlyViewed).toHaveLength(1);

    await request(app).delete('/v1/users/me/recently-viewed').set(authHeader).expect(httpStatus.NO_CONTENT);
    const cleared = await request(app).get('/v1/users/me/recently-viewed').set(authHeader).expect(httpStatus.OK);
    expect(cleared.body.recentlyViewed).toEqual([]);

    const missing = await request(app)
      .post('/v1/users/me/recently-viewed')
      .set(authHeader)
      .send({ targetType: 'destination', targetId: '64b7f9f9f9f9f9f9f9f9f9f9' })
      .expect(httpStatus.NOT_FOUND);
    expect(missing.body.errorCode).toBe('TARGET_NOT_FOUND');
  });
});
