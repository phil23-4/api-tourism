/* eslint-disable no-console, no-restricted-syntax, no-await-in-loop */
const path = require('path');
const http = require('http');

const getJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        let body = '';
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => {
          try {
            resolve({ status: response.statusCode, body: JSON.parse(body) });
          } catch (error) {
            reject(error);
          }
        });
      })
      .on('error', reject);
  });

const targetUrl = process.env.RESTORE_VERIFY_URL;
if (!targetUrl) {
  console.error('RESTORE_VERIFY_URL is required (a disposable database ending in _restore_drill)');
  process.exit(2);
}

const targetDatabase = (() => {
  try {
    return new URL(targetUrl).pathname.replace(/^\//, '');
  } catch (error) {
    console.error(`RESTORE_VERIFY_URL is not a valid MongoDB URL: ${error.message}`);
    process.exit(2);
  }
})();
if (!targetDatabase.endsWith('_restore_drill')) {
  console.error(`Refusing to verify '${targetDatabase}': the database name must end with _restore_drill`);
  process.exit(2);
}

// The verification runs the real application against a disposable database.
// Set a minimal isolated test configuration before any app/config module loads.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URL = targetUrl;
process.env.MONGODB_TEST_URL = targetUrl;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'restore-verification-only-secret';
process.env.DOTENV_CONFIG_PATH = path.join(__dirname, '../tests/fixtures/empty.env');
process.env.SECRETS_DIR = path.join(__dirname, '../tests/fixtures/no-restore-secrets');
process.env.METRICS_ENABLED = 'false';
process.env.OTEL_ENABLED = 'false';
process.env.SENTRY_DSN = '';

const mongoose = require('mongoose');
const models = require('../src/models');
const app = require('../src/app');
const { createHttpServer } = require('../src/utils/httpServer');

const normalizeValue = (value) => {
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => ({ ...result, [key]: normalizeValue(value[key]) }), {});
  }
  return value;
};

const normalizeIndex = (index) => {
  const key = Object.keys(index.key)
    .sort()
    .map((field) => [field, index.key[field]]);
  return JSON.stringify({
    key,
    unique: Boolean(index.unique),
    partialFilterExpression: index.partialFilterExpression ? normalizeValue(index.partialFilterExpression) : null,
    expireAfterSeconds: index.expireAfterSeconds === undefined ? null : index.expireAfterSeconds,
    sparse: Boolean(index.sparse),
    collation: index.collation ? normalizeValue(index.collation) : null,
  });
};

const expectedIndexSignatures = (model) =>
  (model.schema.indexes() || []).map(([fields, options]) => normalizeIndex({ key: fields, ...(options || {}) }));

const run = async () => {
  const startedAt = Date.now();
  const server = createHttpServer(app);
  try {
    await mongoose.connect(targetUrl, { serverSelectionTimeoutMS: 5000 });
    await Promise.all(Object.values(models).map((model) => model.init()));

    const modelList = Object.values(models);
    const collections = modelList.map((model) => model.collection.collectionName).sort();
    const existing = new Set((await mongoose.connection.db.listCollections().toArray()).map((entry) => entry.name));
    const missingCollections = collections.filter((name) => !existing.has(name));
    if (missingCollections.length) throw new Error(`Restore is missing collections: ${missingCollections.join(', ')}`);

    const restoredIndexes = Object.fromEntries(
      await Promise.all(
        modelList.map(async (model) => [
          model.modelName,
          (
            await model.collection.indexes()
          )
            .filter((index) => index.name !== '_id_')
            .map(normalizeIndex)
            .sort(),
        ])
      )
    );

    // Drop every non-_id index on this disposable copy, then prove the app's
    // model definitions rebuild all indexes/constraints.
    for (const model of modelList) {
      try {
        await model.collection.dropIndexes();
      } catch (error) {
        if (!/ns not found|namespace.*not found/i.test(error.message)) throw error;
      }
    }
    await Promise.all(modelList.map((model) => model.createIndexes()));

    const rebuiltIndexes = {};
    for (const model of modelList) {
      const actual = (await model.collection.indexes())
        .filter((index) => index.name !== '_id_')
        .map(normalizeIndex)
        .sort();
      const expected = expectedIndexSignatures(model).sort();
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(`Rebuilt indexes do not match the application model for ${model.modelName}`);
      }
      if (JSON.stringify(actual) !== JSON.stringify(restoredIndexes[model.modelName])) {
        throw new Error(`Restored indexes did not match the source/index build contract for ${model.modelName}`);
      }
      rebuiltIndexes[model.modelName] = actual.length;
    }

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address();
    const readyResponse = await getJson(`http://127.0.0.1:${port}/ready`);
    if (readyResponse.status !== 200 || readyResponse.body.status !== 'ok') {
      throw new Error(`Restored app readiness failed with HTTP ${readyResponse.status}`);
    }

    const audit = await models.AuditEvent.create({
      action: 'content.restored',
      resourceType: 'tour',
      resourceId: new mongoose.Types.ObjectId(),
      requestId: 'ops4:restore-rehearsal',
      metadata: { restoreRehearsal: true },
    });
    const readBack = await models.AuditEvent.findById(audit._id);
    if (!readBack || readBack.metadata.restoreRehearsal !== true)
      throw new Error('Restored database read did not return the probe');
    const update = await models.AuditEvent.updateOne(
      { _id: audit._id },
      { $set: { metadata: { restoreRehearsal: true, verified: true } } }
    );
    if (update.modifiedCount !== 1) throw new Error('Restored database write did not modify the probe');
    await models.AuditEvent.deleteOne({ _id: audit._id });

    const counts = await Promise.all(
      modelList.map(async (model) => [
        model.collection.collectionName,
        await model.countDocuments({}).setOptions({ includeDeleted: true }),
      ])
    );

    console.log(
      JSON.stringify({
        ok: true,
        environment: process.env.REHEARSAL_ENVIRONMENT || 'local',
        database: targetDatabase,
        collectionsVerified: collections.length,
        indexesRebuilt: Object.values(rebuiltIndexes).reduce((sum, count) => sum + count, 0),
        readyStatus: readyResponse.status,
        representativeReadWrite: true,
        documentCounts: Object.fromEntries(counts),
        elapsedMs: Date.now() - startedAt,
      })
    );
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect().catch(() => {});
  }
};

run().catch((error) => {
  console.error(`Restore verification failed: ${error.message}`);
  process.exit(1);
});
