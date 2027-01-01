/**
 * Baseline tracked migration: make sure every index declared by the current
 * Mongoose models exists. This is idempotent and mirrors what startup's
 * model.init() does, giving pre-framework databases a recorded starting point.
 */
const up = async ({ models }) => {
  await Promise.all(Object.keys(models).map((modelName) => models[modelName].createIndexes()));
};

const down = async () => {
  // Indexes may predate this baseline, so removing them would be destructive.
  // Restore from a backup or PITR if an index must be undone.
};

module.exports = { up, down };
