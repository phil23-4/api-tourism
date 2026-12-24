const mongoose = require('mongoose');
const setupTestDB = require('../utils/setupTestDB');
const { withTransaction } = require('../utils/transactions');

const harnessSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    label: { type: String, default: null },
  },
  { versionKey: false }
);
const HarnessItem = mongoose.models.TransactionHarnessItem || mongoose.model('TransactionHarnessItem', harnessSchema);

setupTestDB();

beforeEach(async () => {
  await HarnessItem.init();
  await HarnessItem.deleteMany({});
});

describe('MongoDB transaction harness', () => {
  test('connects tests to a replica set that supports transactions', async () => {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });

    expect(hello.setName).toBeTruthy();
  });

  test('commits and rolls back multi-document writes atomically', async () => {
    await withTransaction(async (session) => {
      await HarnessItem.create(
        [
          { _id: 'committed-a', label: 'a' },
          { _id: 'committed-b', label: 'b' },
        ],
        {
          session,
          ordered: true,
        }
      );
    });

    expect(await HarnessItem.countDocuments({})).toBe(2);

    await expect(
      withTransaction(async (session) => {
        await HarnessItem.create([{ _id: 'rolled-back', label: 'rollback' }], { session });
        throw new Error('force rollback');
      })
    ).rejects.toThrow('force rollback');

    expect(await HarnessItem.countDocuments({ _id: 'rolled-back' })).toBe(0);
  });
});
