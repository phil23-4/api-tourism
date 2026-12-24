const { AsyncLocalStorage } = require('async_hooks');

const leaseStorage = new AsyncLocalStorage();

class JobLeaseLostError extends Error {
  constructor(key, reason = 'Lease lost') {
    super(`Job lease lost for ${key}: ${reason}`);
    this.name = 'JobLeaseLostError';
    this.code = 'JOB_LEASE_LOST';
    this.errorCode = 'JOB_LEASE_LOST';
    this.statusCode = 409;
  }
}

const currentLease = () => leaseStorage.getStore();

const runWithLease = (lease, fn) => leaseStorage.run(lease, fn);

const assertLeaseWritable = () => {
  const lease = currentLease();
  if (lease && !lease.isHeld()) throw new JobLeaseLostError(lease.key);
};

const isLeaseLostError = (error) => Boolean(error && error.code === 'JOB_LEASE_LOST');

module.exports = { JobLeaseLostError, currentLease, runWithLease, assertLeaseWritable, isLeaseLostError };
