/* eslint-disable no-console, no-restricted-syntax, security/detect-non-literal-fs-filename */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');
const { S3Client } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');
const { loadRuntimeSecrets } = require('../src/config/runtimeSecrets');
const { sha256File, encryptBackupFile } = require('../src/utils/backupCrypto');
const JobHeartbeat = require('../src/models/jobHeartbeat.model');

const JOB_NAME = 'backup:mongodb';

const databaseName = (uri) => {
  try {
    const name = new URL(uri).pathname.replace(/^\//, '');
    if (!name) throw new Error('missing database name');
    return name;
  } catch (error) {
    throw new Error(`Invalid MongoDB URL: ${error.message}`);
  }
};

const format = (value) => value.toISOString().replace(/[-:.]/g, '');

const isS3Uri = (value) => typeof value === 'string' && value.startsWith('s3://');

const parseS3Uri = (uri) => {
  const value = String(uri || '');
  if (!value.startsWith('s3://')) throw new Error('Invalid S3 URI; expected s3://bucket/prefix');
  const rest = value.slice('s3://'.length);
  const slashIndex = rest.indexOf('/');
  const bucket = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
  const rawPrefix = slashIndex === -1 ? '' : rest.slice(slashIndex + 1);
  if (!bucket || /\s/.test(bucket)) throw new Error('Invalid S3 URI; expected s3://bucket/prefix');
  return { bucket, prefix: rawPrefix.replace(/^\/+/, '').replace(/\/+$/, '') };
};

const resolveOutputTarget = (raw) => {
  if (isS3Uri(raw)) {
    const { bucket, prefix } = parseS3Uri(raw);
    return { type: 's3', bucket, prefix, destination: raw.replace(/\/+$/, '') };
  }
  return { type: 'filesystem', path: path.resolve(raw) };
};

const uploadFileToS3 = async ({ client, bucket, key, filePath, contentType }) => {
  const upload = new Upload({
    client,
    params: {
      Bucket: bucket,
      Key: key,
      Body: fs.createReadStream(filePath),
      ContentType: contentType,
      ServerSideEncryption: 'AES256',
    },
  });
  await upload.done();
};

const recordBackupHeartbeat = async ({ status, summary, error = null }) => {
  const statusUrl = process.env.BACKUP_STATUS_MONGODB_URL || process.env.MONGODB_URL;
  if (!statusUrl) {
    console.warn('No BACKUP_STATUS_MONGODB_URL (or MONGODB_URL) set; backup heartbeat was not recorded');
    return false;
  }
  try {
    await mongoose.connect(statusUrl, { serverSelectionTimeoutMS: 5000 });
    const now = new Date();
    const common = {
      lastRunAt: now,
      itemsChecked: 1,
      itemsClaimed: 1,
      itemsSucceeded: status === 'succeeded' ? 1 : 0,
      itemsFailed: status === 'succeeded' ? 0 : 1,
      itemsRetrying: 0,
      itemsDeadLettered: status === 'succeeded' ? 0 : 1,
      staleWorkCount: 0,
      lastRunSummary: summary,
    };
    const update =
      status === 'succeeded'
        ? { ...common, lastSuccessAt: now, lastError: null, lastRunStatus: 'succeeded' }
        : {
            ...common,
            lastErrorAt: now,
            lastError: String((error && error.message) || error || 'Backup failed').slice(0, 500),
            lastRunStatus: 'failed',
          };
    await JobHeartbeat.findOneAndUpdate(
      { name: JOB_NAME },
      { $set: update },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    return true;
  } catch (heartbeatError) {
    console.error(`Unable to record backup heartbeat: ${heartbeatError.message}`);
    return false;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
};

const run = async () => {
  loadRuntimeSecrets({
    env: process.env,
    directory: process.env.SECRETS_DIR || (process.env.NODE_ENV === 'production' ? '/run/secrets' : undefined),
  });

  const sourceUrl = process.env.BACKUP_MONGODB_URL;
  const encryptionKey = process.env.BACKUP_ENCRYPTION_KEY;
  const outputDir = process.env.BACKUP_OUTPUT_DIR;
  if (!sourceUrl) throw new Error('BACKUP_MONGODB_URL is required (dedicated backup-reader credential)');
  if (!encryptionKey) throw new Error('BACKUP_ENCRYPTION_KEY is required (32-byte base64 or hex)');
  if (!outputDir) throw new Error('BACKUP_OUTPUT_DIR is required (a separate mounted backup/object-store location)');
  if (process.env.MONGODB_URL && sourceUrl === process.env.MONGODB_URL && process.env.BACKUP_ALLOW_APP_DB_USER !== 'true') {
    throw new Error('BACKUP_MONGODB_URL must use a dedicated backup-reader credential, not the application MONGODB_URL');
  }

  const outputTarget = resolveOutputTarget(outputDir);
  let resolvedOutputDir;
  let s3Output = null;
  if (outputTarget.type === 'filesystem') {
    resolvedOutputDir = outputTarget.path;
    const repoRoot = path.resolve(__dirname, '..');
    if (resolvedOutputDir === repoRoot || resolvedOutputDir.startsWith(`${repoRoot}${path.sep}`)) {
      throw new Error('BACKUP_OUTPUT_DIR must be outside the repository');
    }
  } else {
    // S3 output stages files locally in the ephemeral task filesystem and
    // uploads the encrypted archive + manifest before the heartbeat is written.
    s3Output = outputTarget;
    resolvedOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zim-tourism-backup-output-'));
  }

  const sourceDatabase = databaseName(sourceUrl);
  const startedAt = new Date();
  const backupId = `zim-tourism-${format(startedAt)}-${crypto.randomBytes(4).toString('hex')}`;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zim-tourism-backup-'));
  const archive = path.join(tempDir, 'source.archive.gz');
  const ciphertextPath = path.join(resolvedOutputDir, `${backupId}.archive.gz.enc`);
  const manifestPath = path.join(resolvedOutputDir, `${backupId}.manifest.json`);
  let heartbeatRecorded = true;
  let uploadedKeys = [];

  try {
    fs.mkdirSync(resolvedOutputDir, { recursive: true });
    const dump = spawnSync('mongodump', [`--uri=${sourceUrl}`, `--archive=${archive}`, '--gzip', '--quiet'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    if (dump.error) throw new Error(`Unable to run mongodump: ${dump.error.message}`);
    if (dump.status !== 0) throw new Error(`mongodump failed: ${(dump.stderr || '').trim().slice(0, 1000)}`);

    for (const file of [ciphertextPath, manifestPath]) {
      if (fs.existsSync(file)) throw new Error(`Refusing to overwrite existing backup artifact: ${path.basename(file)}`);
    }
    const plaintextSha256 = await sha256File(archive);
    const plaintextBytes = fs.statSync(archive).size;
    const cryptoInfo = await encryptBackupFile(archive, ciphertextPath, encryptionKey);
    const ciphertextSha256 = await sha256File(ciphertextPath);
    const ciphertextBytes = fs.statSync(ciphertextPath).size;
    const completedAt = new Date();
    const manifest = {
      schemaVersion: 1,
      backupId,
      createdAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      sourceDatabase,
      format: 'mongodump-archive-gzip',
      archive: { sha256: plaintextSha256, bytes: plaintextBytes },
      ciphertext: { file: path.basename(ciphertextPath), sha256: ciphertextSha256, bytes: ciphertextBytes },
      encryption: { ...cryptoInfo, keyId: process.env.BACKUP_ENCRYPTION_KEY_ID || 'v1' },
      retentionDays: Number(process.env.BACKUP_RETENTION_DAYS || 35),
      destination: process.env.BACKUP_DESTINATION || (s3Output ? s3Output.destination : 'mounted-offsite-backup-store'),
      tool: 'mongodump',
    };
    const manifestTmp = `${manifestPath}.tmp`;
    fs.writeFileSync(manifestTmp, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(manifestTmp, manifestPath);

    if (s3Output) {
      const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
      if (!region) throw new Error('AWS_REGION is required when BACKUP_OUTPUT_DIR is an S3 URI');
      const client = new S3Client({ region });
      const keyFor = (fileName) => (s3Output.prefix ? `${s3Output.prefix}/${fileName}` : fileName);
      const ciphertextKey = keyFor(path.basename(ciphertextPath));
      const manifestKey = keyFor(path.basename(manifestPath));
      await uploadFileToS3({
        client,
        bucket: s3Output.bucket,
        key: ciphertextKey,
        filePath: ciphertextPath,
        contentType: 'application/octet-stream',
      });
      await uploadFileToS3({
        client,
        bucket: s3Output.bucket,
        key: manifestKey,
        filePath: manifestPath,
        contentType: 'application/json',
      });
      uploadedKeys = [ciphertextKey, manifestKey];
    }

    const summary = {
      backupId,
      sourceDatabase,
      manifestPath,
      ciphertextPath,
      ciphertextBytes,
      ciphertextSha256,
      plaintextBytes,
      durationMs: completedAt.getTime() - startedAt.getTime(),
      ...(s3Output ? { uploadedTo: s3Output.destination, uploadedKeys } : {}),
    };
    heartbeatRecorded = await recordBackupHeartbeat({ status: 'succeeded', summary });
    if (!heartbeatRecorded) process.exitCode = 1;
    console.log(JSON.stringify({ ok: heartbeatRecorded, ...summary }, null, 2));
  } catch (error) {
    await fs.promises.rm(ciphertextPath, { force: true }).catch(() => {});
    await fs.promises.rm(`${manifestPath}.tmp`, { force: true }).catch(() => {});
    const failureSummary = { backupId, sourceDatabase, error: String(error.message || error).slice(0, 500) };
    await recordBackupHeartbeat({ status: 'failed', summary: failureSummary, error });
    throw error;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (s3Output) fs.rmSync(resolvedOutputDir, { recursive: true, force: true });
  }
};

module.exports = { isS3Uri, parseS3Uri, resolveOutputTarget };

if (require.main === module) {
  run().catch((error) => {
    console.error(`MongoDB backup failed: ${error.message}`);
    process.exit(1);
  });
}
