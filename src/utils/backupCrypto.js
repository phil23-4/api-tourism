/* eslint-disable security/detect-non-literal-fs-filename */
const crypto = require('crypto');
const fs = require('fs');
const { pipeline } = require('stream/promises');

const MAGIC = Buffer.from('ZTBKUP01');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + IV_BYTES + TAG_BYTES;
const KEY_BYTES = 32;

const decodeBackupKey = (value) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error('BACKUP_ENCRYPTION_KEY is required');
  const trimmed = value.trim();
  const key = /^[0-9a-fA-F]{64}$/.test(trimmed) ? Buffer.from(trimmed, 'hex') : Buffer.from(trimmed, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error('BACKUP_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex or base64)');
  }
  return key;
};

const sha256File = (filePath) =>
  new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });

/**
 * Encrypt a plaintext archive into `[magic][iv][auth tag][ciphertext]`.
 * A fresh random IV is generated for every backup.
 */
const encryptBackupFile = async (inputPath, outputPath, keyValue) => {
  const key = decodeBackupKey(keyValue);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertextPath = `${outputPath}.cipher.${process.pid}.tmp`;
  try {
    await pipeline(fs.createReadStream(inputPath), cipher, fs.createWriteStream(ciphertextPath));
    const tag = cipher.getAuthTag();
    const header = Buffer.concat([MAGIC, iv, tag]);
    const output = fs.createWriteStream(outputPath);
    await new Promise((resolve, reject) => {
      output.once('error', reject);
      output.write(header, (error) => (error ? reject(error) : resolve()));
    });
    await pipeline(fs.createReadStream(ciphertextPath), output);
    return { algorithm: 'aes-256-gcm', headerBytes: HEADER_BYTES, ivBytes: IV_BYTES, tagBytes: TAG_BYTES };
  } finally {
    await fs.promises.rm(ciphertextPath, { force: true }).catch(() => {});
  }
};

const decryptBackupFile = async (inputPath, outputPath, keyValue) => {
  const key = decodeBackupKey(keyValue);
  const handle = await fs.promises.open(inputPath, 'r');
  let header;
  let fileSize;
  try {
    fileSize = (await handle.stat()).size;
    if (fileSize <= HEADER_BYTES) throw new Error('Backup file is too small or truncated');
    header = Buffer.alloc(HEADER_BYTES);
    await handle.read(header, 0, HEADER_BYTES, 0);
  } finally {
    await handle.close();
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Backup file has an invalid encryption header');
  const iv = header.subarray(MAGIC.length, MAGIC.length + IV_BYTES);
  const tag = header.subarray(MAGIC.length + IV_BYTES, HEADER_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  await pipeline(fs.createReadStream(inputPath, { start: HEADER_BYTES }), decipher, fs.createWriteStream(outputPath));
};

module.exports = {
  HEADER_BYTES,
  decodeBackupKey,
  sha256File,
  encryptBackupFile,
  decryptBackupFile,
};
