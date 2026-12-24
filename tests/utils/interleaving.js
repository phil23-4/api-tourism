/**
 * Test controls for forcing and pausing concurrent operations.
 *
 * These helpers do not introduce timing sleeps. A test can put `barrier.wait()`
 * at a read/write boundary, await `barrier.released` until every participant is
 * paused there, and then release all participants together.
 */

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const createBarrier = (participants) => {
  if (!Number.isInteger(participants) || participants < 2) {
    throw new Error('A barrier needs at least two participants');
  }

  let arrived = 0;
  let released = false;
  const waiters = [];
  const release = deferred();

  return {
    released: release.promise,
    async wait() {
      if (released) throw new Error('This barrier has already been released');
      arrived += 1;
      if (arrived === participants) {
        released = true;
        waiters.splice(0).forEach((resolve) => resolve());
        release.resolve();
        return;
      }
      await new Promise((resolve) => waiters.push(resolve));
    },
  };
};

module.exports = { createBarrier, deferred };
