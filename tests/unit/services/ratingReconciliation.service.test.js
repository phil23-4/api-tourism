jest.mock('../../../src/models', () => ({
  Review: { aggregate: jest.fn() },
  Tour: { find: jest.fn(), collection: { bulkWrite: jest.fn() } },
  Attraction: { find: jest.fn(), collection: { bulkWrite: jest.fn() } },
}));

const { Attraction, Review, Tour } = require('../../../src/models');
const { reconcileRatingCaches, roundAverage } = require('../../../src/services/ratingReconciliation.service');

const cursorOf = (docs) => ({
  [Symbol.asyncIterator]() {
    let index = 0;
    return {
      async next() {
        if (index >= docs.length) return { done: true, value: undefined };
        const value = docs[index];
        index += 1;
        return { done: false, value };
      },
    };
  },
});

const mockFind = (model, docs) => {
  model.find.mockReturnValue({ lean: () => ({ cursor: () => cursorOf(docs) }) });
};

describe('ratingReconciliation.service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Tour.collection.bulkWrite.mockResolvedValue({});
    Attraction.collection.bulkWrite.mockResolvedValue({});
  });

  test('recomputes drifted cached ratings and resets documents with no visible reviews', async () => {
    Review.aggregate
      .mockResolvedValueOnce([{ _id: 'tour-1', ratingsQuantity: 2, ratingsAverage: 4.333 }])
      .mockResolvedValueOnce([{ _id: 'attraction-1', ratingsQuantity: 1, ratingsAverage: 5 }]);
    mockFind(Tour, [
      { _id: 'tour-1', ratingsQuantity: 1, ratingsAverage: 9 },
      { _id: 'tour-2', ratingsQuantity: 0, ratingsAverage: 0 },
    ]);
    mockFind(Attraction, [
      { _id: 'attraction-1', ratingsQuantity: 1, ratingsAverage: 5 },
      { _id: 'attraction-2', ratingsQuantity: 3, ratingsAverage: 2 },
    ]);

    const result = await reconcileRatingCaches();

    expect(result).toEqual({
      toursChecked: 2,
      toursCorrected: 1,
      attractionsChecked: 2,
      attractionsCorrected: 1,
      checked: 4,
      corrected: 2,
    });
    expect(Tour.collection.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: {
            filter: { _id: 'tour-1' },
            update: { $set: { ratingsQuantity: 2, ratingsAverage: 4.3 } },
          },
        },
      ],
      { ordered: false }
    );
    expect(Attraction.collection.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: {
            filter: { _id: 'attraction-2' },
            update: { $set: { ratingsQuantity: 0, ratingsAverage: 0 } },
          },
        },
      ],
      { ordered: false }
    );
  });

  test('does not rewrite documents whose cache already matches the rounded aggregate', async () => {
    Review.aggregate
      .mockResolvedValueOnce([{ _id: 'tour-1', ratingsQuantity: 3, ratingsAverage: 4.333 }])
      .mockResolvedValueOnce([]);
    mockFind(Tour, [{ _id: 'tour-1', ratingsQuantity: 3, ratingsAverage: 4.3 }]);
    mockFind(Attraction, [{ _id: 'attraction-1', ratingsQuantity: 0, ratingsAverage: 0 }]);

    const result = await reconcileRatingCaches();

    expect(result).toMatchObject({ checked: 2, corrected: 0 });
    expect(Tour.collection.bulkWrite).not.toHaveBeenCalled();
    expect(Attraction.collection.bulkWrite).not.toHaveBeenCalled();
  });

  test('rounds averages to the model setter precision', () => {
    expect(roundAverage(4.333)).toBe(4.3);
    expect(roundAverage(4.35)).toBe(4.4);
    expect(roundAverage(undefined)).toBe(0);
  });
});
