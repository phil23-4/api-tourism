/* eslint-disable no-console, security/detect-non-literal-fs-filename */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');
const { loadRuntimeSecrets } = require('../src/config/runtimeSecrets');
const { sha256File, decryptBackupFile } = require('../src/utils/backupCrypto');

const databaseName = (uri) => {
  try {
    const name = new URL(uri).pathname.replace(/^\//, '');
    if (!name) throw new Error('missing database name');
    return name;
  } catch (error) {
    throw new Error(`Invalid MongoDB URL: ${error.message}`);
  }
};

const run = async () => {
  loadRuntimeSecrets({
    env: process.env,
    directory: process.env.SECRETS_DIR || (process.env.NODE_ENV === 'production' ? '/run/secrets' : undefined),
  });

  const manifestPath = process.env.BACKUP_MANIFEST;
  const targetUrl = process.env.RESTORE_DRILL_URL;
  const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY;
  if (!manifestPath) throw new Error('BACKUP_MANIFEST is required');
  if (!targetUrl) throw new Error('RESTORE_DRILL_URL is required (a disposable database ending in _restore_drill)');
  if (!encryptionKey) throw new Error('BACKUP_ENCRYPTION_KEY is required (32-byte base64 or hex)');

  const targetDatabase = databaseName(targetUrl);
  if (!targetDatabase.endsWith('_restore_drill')) {
    throw new Error(`Refusing to restore into '${targetDatabase}': the database name must end with _restore_drill`);
  }
  if (process.env.NODE_ENV === 'production' && process.env.RESTORE_DRILL_ALLOW_PRODUCTION !== 'true') {
    throw new Error('Refusing production restore of an archive unless RESTORE_DRILL_ALLOW_PRODUCTION=true');
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.schemaVersion !== 1) throw new Error('Unsupported backup manifest schemaVersion');
  if (!manifest.backupId || !manifest.sourceDatabase || !manifest.ciphertext || !manifest.archive) {
    throw new Error('Backup manifest is missing required fields');
  }
  if (targetDatabase === manifest.sourceDatabase) {
    throw new Error('RESTORE_DRILL_URL must point at a different database than the backup source');
  }
  if (path.basename(manifest.ciphertext.file) !== manifest.ciphertext.file) {
    throw new Error('Backup manifest ciphertext.file must be a basename');
  }
  const manifestDir = path.dirname(path.resolve(manifestPath));
  const ciphertextPath = path.resolve(manifestDir, manifest.ciphertext.file);
  if (path.dirname(ciphertextPath) !== manifestDir) throw new Error('Backup ciphertext path escaped the manifest directory');

  const startedAt = Date.now();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zim-tourism-restore-'));
  const archive = path.join(tempDir, 'restore.archive.gz');
  let restored = false;
  try {
    if ((await sha256File(ciphertextPath)) !== manifest.ciphertext.sha256) {
      throw new Error('Encrypted backup checksum does not match the manifest');
    }
    await decryptBackupFile(ciphertextPath, archive, encryptionKey);
    if ((await sha256File(archive)) !== manifest.archive.sha256) {
      throw new Error('Decrypted backup checksum does not match the manifest');
    }
    if (fs.statSync(archive).size !== manifest.archive.bytes) {
      throw new Error('Decrypted backup size does not match the manifest');
    }

    const restore = spawnSync(
      'mongorestore',
      [
        `--uri=${targetUrl}`,
        `--archive=${archive}`,
        '--gzip',
        '--drop',
        `--nsInclude=${manifest.sourceDatabase}.*`,
        `--nsFrom=${manifest.sourceDatabase}.*`,
        `--nsTo=${targetDatabase}.*`,
        '--quiet',
      ],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
    );
    if (restore.error) throw new Error(`Unable to run mongorestore: ${restore.error.message}`);
    if (restore.status !== 0) throw new Error(`mongorestore failed: ${(restore.stderr || '').trim().slice(0, 1000)}`);
    restored = true;

    const verified = spawnSync(process.execPath, [path.join(__dirname, 'restore-verify.js')], {
      env: {
        ...process.env,
        RESTORE_VERIFY_URL: targetUrl,
        REHEARSAL_ENVIRONMENT: process.env.REHEARSAL_ENVIRONMENT || 'local',
      },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (verified.error) throw new Error(`Unable to run restore verification: ${verified.error.message}`);
    if (verified.status !== 0) {
      throw new Error(`Restore verification failed: ${(verified.stderr || verified.stdout || '').trim().slice(0, 2000)}`);
    }
    const lines = (verified.stdout || '').trim().split('\n').filter(Boolean);
    const verification = JSON.parse(lines[lines.length - 1]);
    if (!verification.ok) throw new Error('Restore verification did not report ok');

    const completedAt = new Date();
    const backupCompletedAt = new Date(manifest.completedAt || manifest.createdAt);
    const result = {
      ok: true,
      environment: verification.environment,
      backupId: manifest.backupId,
      sourceDatabase: manifest.sourceDatabase,
      targetDatabase,
      backupCompletedAt: backupCompletedAt.toISOString(),
      restoredAt: completedAt.toISOString(),
      dataLossWindowSeconds: Math.max(0, Math.round((completedAt.getTime() - backupCompletedAt.getTime()) / 1000)),
      restoreElapsedMs: completedAt.getTime() - startedAt,
      verification,
    };

    if (process.env.RESTORE_DRILL_KEEP !== 'true') {
      const dropConnection = await mongoose.createConnection(targetUrl, { serverSelectionTimeoutMS: 10000 }).asPromise();
      try {
        await dropConnection.dropDatabase();
        result.dropped = true;
      } catch (dropError) {
        throw new Error(`Unable to drop restore drill database: ${dropError.message}`);
      } finally {
        await dropConnection.close().catch(() => {});
      }
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    if (restored) console.error(`Restored database '${targetDatabase}' was kept for inspection.`);
    throw error;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
};

run().catch((error) => {
  console.error(`Restore rehearsal failed: ${error.message}`);
  process.exit(1);
});
