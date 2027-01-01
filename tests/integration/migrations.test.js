/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const os = require('os');
const path = require('path');
const mongoose = require('mongoose');
const setupTestDB = require('../utils/setupTestDB');
const { SchemaMigration } = require('../../src/models');
const { acquireLock, releaseLock } = require('../../src/utils/jobLock');
const { MIGRATION_LOCK_KEY, loadMigrations, migrationStatus, runUp, runDown } = require('../../scripts/migrate');

setupTestDB();

const directories = [];

const makeDirectory = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'api-tourism-migrations-'));
  directories.push(directory);
  return directory;
};

const writeMigration = (directory, name, source) => fs.writeFileSync(path.join(directory, `${name}.js`), source);

const migrationSource = (step) =>
  [
    'module.exports = {',
    '  up: async ({ mongoose }) => {',
    "    await mongoose.connection.db.collection('migrationtest').updateOne(",
    "      { _id: 'state' },",
    `      { $set: { step: ${step} } },`,
    '      { upsert: true }',
    '    );',
    '  },',
    '  down: async ({ mongoose }) => {',
    "    await mongoose.connection.db.collection('migrationtest').updateOne(",
    "      { _id: 'state' },",
    `      { $set: { step: ${step - 1} } },`,
    '      { upsert: true }',
    '    );',
    '  },',
    '};',
  ].join('\n');

const state = () => mongoose.connection.db.collection('migrationtest').findOne({ _id: 'state' });

beforeEach(async () => {
  await mongoose.connection.db.collection('migrationtest').deleteMany({});
});

const first = '20270101000001-first';
const second = '20270101000002-second';

const twoMigrations = () => {
  const directory = makeDirectory();
  writeMigration(directory, first, migrationSource(1));
  writeMigration(directory, second, migrationSource(2));
  return directory;
};

afterAll(() => {
  directories.forEach((directory) => fs.rmSync(directory, { recursive: true, force: true }));
});

describe('Tracked schema migrations', () => {
  test('loads timestamped migrations in filename order and rejects malformed files', () => {
    const directory = twoMigrations();
    const loaded = loadMigrations({ directory });
    expect(loaded.map((migration) => migration.name)).toEqual([first, second]);
    expect(loaded[0].checksum).toMatch(/^[a-f0-9]{64}$/);

    writeMigration(directory, 'bad-name', migrationSource(3));
    expect(() => loadMigrations({ directory })).toThrow(/Invalid migration filename/);
  });

  test('applies pending migrations in order, records checksums, and is idempotent', async () => {
    const directory = twoMigrations();
    const firstRun = await runUp({ directory });
    expect(firstRun.applied.map((migration) => migration.name)).toEqual([first, second]);
    expect((await state()).step).toBe(2);

    const records = await SchemaMigration.find().sort({ name: 1 }).lean();
    expect(records.map((record) => record.name)).toEqual([first, second]);
    expect(records.every((record) => /^[a-f0-9]{64}$/.test(record.checksum))).toBe(true);
    expect(records.every((record) => record.appliedAt instanceof Date)).toBe(true);

    const secondRun = await runUp({ directory });
    expect(secondRun.applied).toEqual([]);
    expect(await SchemaMigration.countDocuments()).toBe(2);
    expect(await migrationStatus({ directory })).toMatchObject({ applied: 2, pending: 0, modified: 0, missing: 0 });
  });

  test('supports dry-run and --to without applying anything early', async () => {
    const directory = twoMigrations();
    const dryRun = await runUp({ directory, dryRun: true });
    expect(dryRun).toMatchObject({ dryRun: true, planned: [first, second], applied: [] });
    expect(await SchemaMigration.countDocuments()).toBe(0);
    expect(await state()).toBeNull();

    const partial = await runUp({ directory, to: first });
    expect(partial.applied.map((migration) => migration.name)).toEqual([first]);
    expect((await state()).step).toBe(1);
    expect((await migrationStatus({ directory })).items.map((item) => item.state)).toEqual(['applied', 'pending']);

    const rest = await runUp({ directory });
    expect(rest.applied.map((migration) => migration.name)).toEqual([second]);
    expect((await state()).step).toBe(2);
  });

  test('refuses to run when an applied migration file is modified or missing', async () => {
    const directory = twoMigrations();
    await runUp({ directory });

    const filePath = path.join(directory, `${first}.js`);
    fs.writeFileSync(filePath, `${migrationSource(42)}\n// edited after apply\n`);
    await expect(runUp({ directory })).rejects.toThrow(/modified after it was applied/);
    expect((await migrationStatus({ directory })).items[0].state).toBe('modified');

    fs.unlinkSync(filePath);
    await expect(runUp({ directory })).rejects.toThrow(/has no file/);
    expect(await migrationStatus({ directory })).toMatchObject({ missing: 1 });
  });

  test('rolls back only the latest applied migration and supports dry-run', async () => {
    const directory = twoMigrations();
    await runUp({ directory });

    await expect(runDown({ directory, name: first })).rejects.toThrow(/Only the latest applied migration/);
    const rolledBack = await runDown({ directory });
    expect(rolledBack.rolledBack).toEqual([second]);
    expect((await state()).step).toBe(1);
    expect(await SchemaMigration.countDocuments()).toBe(1);

    const dryRun = await runDown({ directory, dryRun: true });
    expect(dryRun).toMatchObject({ dryRun: true, planned: [first], rolledBack: [] });
    expect((await state()).step).toBe(1);

    await runDown({ directory });
    expect((await state()).step).toBe(0);
    expect(await SchemaMigration.countDocuments()).toBe(0);
    await expect(runDown({ directory })).rejects.toThrow(/No applied migrations/);
  });

  test('refuses to run while another process holds the schema-migrations lock', async () => {
    const directory = twoMigrations();
    const lock = await acquireLock(MIGRATION_LOCK_KEY, 60 * 1000);
    try {
      await expect(runUp({ directory })).rejects.toThrow(/schema-migrations" lock/);
    } finally {
      await releaseLock(lock);
    }
    expect(await SchemaMigration.countDocuments()).toBe(0);

    await runUp({ directory });
    expect((await state()).step).toBe(2);
  });

  test('stops at a failing migration and records only the migrations that completed', async () => {
    const directory = makeDirectory();
    writeMigration(directory, first, migrationSource(1));
    writeMigration(
      directory,
      '20270101000002-fails',
      ['module.exports = {', "  up: async () => { throw new Error('boom'); },", '  down: async () => {},', '};'].join('\n')
    );

    await expect(runUp({ directory })).rejects.toThrow(/Migration "20270101000002-fails" failed: boom/);
    const records = await SchemaMigration.find().lean();
    expect(records.map((record) => record.name)).toEqual([first]);
    expect((await state()).step).toBe(1);
  });
});
