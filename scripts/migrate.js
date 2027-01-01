/* eslint-disable no-console, no-await-in-loop, no-restricted-syntax, no-continue, global-require, import/no-dynamic-require, security/detect-non-literal-fs-filename */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const config = require('../src/config/config');
const logger = require('../src/config/logger');
const models = require('../src/models');
const { withLock } = require('../src/utils/jobLock');

const { SchemaMigration } = models;

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
const MIGRATION_FILE_PATTERN = /^\d{14}-[a-z0-9-]+\.js$/;
const MIGRATION_LOCK_KEY = 'schema-migrations';
const MIGRATION_LOCK_TTL_MS = 15 * 60 * 1000;

const USAGE = [
  'Usage:',
  '  yarn migrate status',
  '  yarn migrate up [--to <migration-name>] [--dry-run]',
  '  yarn migrate down [--name <migration-name>] [--dry-run]',
].join('\n');

const checksumOf = (source) => crypto.createHash('sha256').update(source).digest('hex');

/**
 * Load every migration module in filename order. Files are validated before
 * anything runs so a malformed file can never leave a half-applied release.
 * @param {{directory?: string}} [options]
 */
const loadMigrations = ({ directory = MIGRATIONS_DIR } = {}) => {
  if (!fs.existsSync(directory)) return [];

  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => {
      if (!MIGRATION_FILE_PATTERN.test(entry.name)) {
        throw new Error(`Invalid migration filename "${entry.name}". Expected <YYYYMMDDHHMMSS>-<kebab-case>.js`);
      }
      const filePath = path.join(directory, entry.name);
      const source = fs.readFileSync(filePath, 'utf8');
      const migration = require(filePath);
      if (!migration || typeof migration.up !== 'function' || typeof migration.down !== 'function') {
        throw new Error(`Migration "${entry.name}" must export up(context) and down(context) functions`);
      }
      return {
        name: path.basename(entry.name, '.js'),
        path: filePath,
        checksum: checksumOf(source),
        up: migration.up,
        down: migration.down,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
};

const appliedMigrations = () => SchemaMigration.find().sort({ name: 1 }).lean();

const assertConsistent = (migrations, applied) => {
  const files = new Map(migrations.map((migration) => [migration.name, migration]));
  applied.forEach((record) => {
    const file = files.get(record.name);
    if (!file) {
      throw new Error(
        `Applied migration "${record.name}" has no file in ${MIGRATIONS_DIR}. Restore the file or reconcile the schemamigrations record before continuing.`
      );
    }
    if (file.checksum !== record.checksum) {
      throw new Error(
        `Applied migration "${record.name}" was modified after it was applied (checksum mismatch). Create a new migration instead of editing an applied one.`
      );
    }
  });
};

const migrationStatus = async ({ directory = MIGRATIONS_DIR } = {}) => {
  const migrations = loadMigrations({ directory });
  const applied = await appliedMigrations();
  const appliedByName = new Map(applied.map((record) => [record.name, record]));
  const fileNames = new Set(migrations.map((migration) => migration.name));

  const items = migrations.map((migration) => {
    const record = appliedByName.get(migration.name);
    let state = 'pending';
    if (record) state = record.checksum === migration.checksum ? 'applied' : 'modified';
    return {
      name: migration.name,
      state,
      checksum: migration.checksum,
      appliedChecksum: record ? record.checksum : null,
      appliedAt: record ? record.appliedAt : null,
      durationMs: record ? record.durationMs : null,
    };
  });
  applied
    .filter((record) => !fileNames.has(record.name))
    .forEach((record) => {
      items.push({
        name: record.name,
        state: 'missing',
        checksum: null,
        appliedChecksum: record.checksum,
        appliedAt: record.appliedAt,
        durationMs: record.durationMs,
      });
    });

  const count = (state) => items.filter((item) => item.state === state).length;
  return {
    items,
    applied: count('applied'),
    pending: count('pending'),
    modified: count('modified'),
    missing: count('missing'),
  };
};

const selectPending = (migrations, appliedNames, to) =>
  migrations.filter((migration) => {
    if (appliedNames.has(migration.name)) return false;
    if (to && migration.name > to) return false;
    return true;
  });

const lockError = () =>
  new Error('Another migration process holds the "schema-migrations" lock. Wait for it to finish and retry.');

const wrapMigrationError = (migration, error) => {
  const wrapped = new Error(`Migration "${migration.name}" failed: ${error.message}`);
  wrapped.stack = `${wrapped.stack}\nCaused by: ${error.stack || error.message}`;
  return wrapped;
};

/**
 * Apply pending migrations in filename order. Each migration is recorded only
 * after its up() resolves; migrations must therefore be idempotent so a crash
 * between the data change and the record is safe to retry.
 * @param {{directory?: string, to?: string, dryRun?: boolean}} [options]
 */
const runUp = async ({ directory = MIGRATIONS_DIR, to = null, dryRun = false } = {}) => {
  const migrations = loadMigrations({ directory });
  if (to && !migrations.some((migration) => migration.name === to)) {
    throw new Error(`Unknown migration "${to}"`);
  }

  const applied = await appliedMigrations();
  assertConsistent(migrations, applied);
  const pending = selectPending(migrations, new Set(applied.map((record) => record.name)), to);
  const planned = pending.map((migration) => migration.name);

  if (dryRun) return { dryRun: true, planned, applied: [] };
  if (!pending.length) return { dryRun: false, planned, applied: [] };

  const outcome = await withLock(MIGRATION_LOCK_KEY, MIGRATION_LOCK_TTL_MS, async () => {
    // Re-read inside the lock: another operator may have applied migrations
    // between the preflight read and lock acquisition.
    const lockedMigrations = loadMigrations({ directory });
    const lockedApplied = await appliedMigrations();
    assertConsistent(lockedMigrations, lockedApplied);
    const selected = selectPending(lockedMigrations, new Set(lockedApplied.map((record) => record.name)), to);
    const executed = [];

    for (const migration of selected) {
      const startedAt = Date.now();
      try {
        await migration.up({ mongoose, models, logger });
      } catch (error) {
        throw wrapMigrationError(migration, error);
      }
      const durationMs = Date.now() - startedAt;
      await SchemaMigration.create({
        name: migration.name,
        checksum: migration.checksum,
        appliedAt: new Date(),
        durationMs,
        executedBy: process.env.RELEASE || process.env.HOSTNAME || null,
      });
      logger.info(`Applied migration ${migration.name} in ${durationMs}ms`);
      executed.push({ name: migration.name, durationMs });
    }
    return executed;
  });

  if (!outcome.acquired) throw lockError();
  return { dryRun: false, planned, applied: outcome.result };
};

/**
 * Roll back the latest applied migration, or a named migration only when it is
 * the latest. Deletes its tracking record so it can be applied again later.
 * @param {{directory?: string, name?: string, dryRun?: boolean}} [options]
 */
const runDown = async ({ directory = MIGRATIONS_DIR, name = null, dryRun = false } = {}) => {
  const migrations = loadMigrations({ directory });
  const applied = await appliedMigrations();
  assertConsistent(migrations, applied);
  if (!applied.length) throw new Error('No applied migrations to roll back');

  const latest = applied[applied.length - 1];
  if (name && name !== latest.name) {
    if (applied.some((record) => record.name === name)) {
      throw new Error(`Only the latest applied migration can be rolled back; "${latest.name}" is newer than "${name}"`);
    }
    throw new Error(`Migration "${name}" is not applied`);
  }
  if (dryRun) return { dryRun: true, planned: [latest.name], rolledBack: [] };

  const outcome = await withLock(MIGRATION_LOCK_KEY, MIGRATION_LOCK_TTL_MS, async () => {
    const lockedMigrations = loadMigrations({ directory });
    const lockedApplied = await appliedMigrations();
    assertConsistent(lockedMigrations, lockedApplied);
    if (!lockedApplied.length) throw new Error('No applied migrations to roll back');

    const lockedLatest = lockedApplied[lockedApplied.length - 1];
    if (lockedLatest.name !== latest.name) {
      throw new Error(
        `Applied migrations changed while waiting for the lock; "${lockedLatest.name}" is now the latest applied migration`
      );
    }
    const migration = lockedMigrations.find((candidate) => candidate.name === lockedLatest.name);
    try {
      await migration.down({ mongoose, models, logger });
    } catch (error) {
      throw wrapMigrationError(migration, error);
    }
    await SchemaMigration.deleteOne({ _id: { $eq: lockedLatest._id } });
    logger.info(`Rolled back migration ${migration.name}`);
    return migration.name;
  });

  if (!outcome.acquired) throw lockError();
  return { dryRun: false, planned: [latest.name], rolledBack: [outcome.result] };
};

const parseCliArgs = (argv = []) => {
  const options = { command: argv[0] || 'help', dryRun: argv.includes('--dry-run'), to: null, name: null };
  for (let index = 1; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--dry-run') continue;
    if (argument === '--to' || argument === '--name') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${argument} requires a migration name`);
      options[argument === '--to' ? 'to' : 'name'] = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown option "${argument}"`);
  }
  return options;
};

const connect = () =>
  mongoose.connect(config.mongoose.url, { serverSelectionTimeoutMS: config.mongoose.serverSelectionTimeoutMs });

const printStatus = (report) => {
  report.items.forEach((item) => {
    const appliedAt = item.appliedAt ? ` (applied ${new Date(item.appliedAt).toISOString()})` : '';
    console.log(`${item.state.padEnd(8)} ${item.name}${appliedAt}`);
  });
  console.log(
    `${report.applied} applied, ${report.pending} pending, ${report.modified} modified, ${report.missing} missing`
  );
};

const main = async (argv = process.argv.slice(2)) => {
  const options = parseCliArgs(argv);
  if (options.command === 'help' || options.command === '--help' || options.command === '-h') {
    console.log(USAGE);
    return;
  }
  if (!['status', 'up', 'down'].includes(options.command)) {
    throw new Error(`Unknown command "${options.command}".\n${USAGE}`);
  }

  await connect();
  try {
    if (options.command === 'status') {
      printStatus(await migrationStatus());
      return;
    }
    if (options.command === 'up') {
      const result = await runUp({ to: options.to, dryRun: options.dryRun });
      if (result.dryRun) {
        console.log(result.planned.length ? `Would apply: ${result.planned.join(', ')}` : 'No pending migrations');
      } else {
        console.log(
          result.applied.length
            ? `Applied: ${result.applied.map((migration) => migration.name).join(', ')}`
            : 'No pending migrations'
        );
      }
      return;
    }
    const result = await runDown({ name: options.name, dryRun: options.dryRun });
    if (result.dryRun) {
      console.log(`Would roll back: ${result.planned.join(', ')}`);
    } else {
      console.log(`Rolled back: ${result.rolledBack.join(', ')}`);
    }
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main().catch((error) => {
    logger.error(`Migration command failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  MIGRATIONS_DIR,
  MIGRATION_LOCK_KEY,
  loadMigrations,
  migrationStatus,
  runUp,
  runDown,
  parseCliArgs,
  main,
};
