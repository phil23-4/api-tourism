/* eslint-disable no-console, no-await-in-loop */
const { performance } = require('perf_hooks');
const bcrypt = require('bcryptjs');
const config = require('../src/config/config');

const rounds = config.auth.passwordHashCost;
const samples = 5;
const samplePassword = 'A1-benchmark-password-within-72-bytes';

const run = async () => {
  // Warm up the allocator/crypto path, then measure full salted hashes.
  await bcrypt.hash(samplePassword, rounds);
  const timings = [];
  for (let index = 0; index < samples; index += 1) {
    const started = performance.now();
    await bcrypt.hash(samplePassword, rounds);
    timings.push(performance.now() - started);
  }
  const averageMs = Math.round(timings.reduce((sum, value) => sum + value, 0) / timings.length);
  const maxMs = Math.round(Math.max(...timings));
  console.log(JSON.stringify({ rounds, samples, averageMs, maxMs }, null, 2));
  if (averageMs > 1000) {
    console.error('bcrypt target exceeded 1000ms per hash on this host; lower only to the documented minimum cost 10.');
    process.exitCode = 1;
  }
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
