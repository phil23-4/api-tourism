const setupTestDB = require('../utils/setupTestDB');
const { Booking, ExportJob, Payment, Payout, Refund, Review, UnsubscribeToken } = require('../../src/models');

setupTestDB();

const hasIndex = async (model, name) => (await model.collection.indexes()).some((index) => index.name === name);

describe('DATA-2 index migration', () => {
  test('the new lease, active-token, and actor-scoped idempotency indexes are rebuilt after removal', async () => {
    const expected = [
      [ExportJob, 'status_1_leaseExpiresAt_1_createdAt_1'],
      [ExportJob, 'export_job_actor_idempotency_key_unique'],
      [UnsubscribeToken, 'expiresAt_1'],
      [Booking, 'booking_user_idempotency_key_unique'],
      [Review, 'review_user_idempotency_key_unique'],
      [Payment, 'payment_actor_idempotency_key_unique'],
      [Refund, 'refund_actor_idempotency_key_unique'],
      [Payout, 'payout_actor_idempotency_key_unique'],
    ];
    await Promise.all(
      expected.map(async ([model, name]) => {
        if (await hasIndex(model, name)) await model.collection.dropIndex(name);
      })
    );
    await Promise.all([
      ExportJob.createIndexes(),
      UnsubscribeToken.createIndexes(),
      Booking.createIndexes(),
      Review.createIndexes(),
      Payment.createIndexes(),
      Refund.createIndexes(),
      Payout.createIndexes(),
    ]);

    await Promise.all(expected.map(async ([model, name]) => expect(await hasIndex(model, name)).toBe(true)));
    const exportIndexes = await ExportJob.collection.indexes();
    expect(exportIndexes.find((index) => index.name === 'status_1_leaseExpiresAt_1_createdAt_1').key).toEqual({
      status: 1,
      leaseExpiresAt: 1,
      createdAt: 1,
    });
    const exportKeyIndex = exportIndexes.find((index) => index.name === 'export_job_actor_idempotency_key_unique');
    expect(exportKeyIndex).toMatchObject({ unique: true });
    expect(exportKeyIndex.partialFilterExpression).toMatchObject({ idempotencyKey: { $type: 'string' } });
    const tokenTtlIndex = (await UnsubscribeToken.collection.indexes()).find((index) => index.name === 'expiresAt_1');
    expect(tokenTtlIndex.expireAfterSeconds).toBe(0);
  });
});
