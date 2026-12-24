const { assertLeaseWritable } = require('../../utils/jobLeaseContext');

/**
 * Every Mongoose write performed by a worker callback is checked against the
 * active job lease. Once renewal fails or the lease passes its expiry, writes
 * fail closed before reaching MongoDB, regardless of which service initiated
 * them. Non-worker request code has no active lease context and is unaffected.
 */
const jobLeaseGuardPlugin = (schema) => {
  const guard = function guardLease() {
    assertLeaseWritable();
  };
  schema.pre('save', guard);
  schema.pre('insertMany', guard);
  schema.pre('bulkWrite', guard);
  ['findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'updateMany', 'replaceOne', 'deleteMany'].forEach((hook) =>
    schema.pre(hook, { query: true, document: false }, guard)
  );
  ['updateOne', 'deleteOne'].forEach((hook) => {
    schema.pre(hook, { query: true, document: false }, guard);
    schema.pre(hook, { query: false, document: true }, guard);
  });
};

module.exports = jobLeaseGuardPlugin;
