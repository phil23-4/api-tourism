/* eslint-disable security/detect-child-process */
const { spawnSync } = require('child_process');
const path = require('path');

const repoRoot = path.resolve(__dirname, '../..');

/**
 * Execute a worker script in a fresh Node process against the test database.
 *
 * A recovery test can write partial state, run the worker here to simulate a
 * restart with no in-memory state, and then assert the database-side recovery.
 */
const runNodeProcess = (scriptPath, env = {}) => {
  const result = spawnSync(process.execPath, [path.resolve(repoRoot, scriptPath)], {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
};

module.exports = { runNodeProcess };
