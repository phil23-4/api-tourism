/* eslint-disable security/detect-non-literal-fs-filename */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  HEADER_BYTES,
  decodeBackupKey,
  sha256File,
  encryptBackupFile,
  decryptBackupFile,
} = require('../../../src/utils/backupCrypto');

const makeKey = () => crypto.randomBytes(32).toString('base64');

describe('OPS-4 backup archive encryption', () => {
  let directory;
  let plain;
  let encrypted;
  let recovered;

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ops4-backup-'));
    plain = path.join(directory, 'source.archive.gz');
    encrypted = path.join(directory, 'source.archive.gz.enc');
    recovered = path.join(directory, 'restored.archive.gz');
    fs.writeFileSync(plain, crypto.randomBytes(4096));
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('round-trips a binary backup with AES-256-GCM and a header', async () => {
    const key = makeKey();
    const info = await encryptBackupFile(plain, encrypted, key);
    const ciphertext = fs.readFileSync(encrypted);
    expect(info).toMatchObject({ algorithm: 'aes-256-gcm', headerBytes: HEADER_BYTES });
    expect(ciphertext.subarray(0, 8).toString()).toBe('ZTBKUP01');
    expect(ciphertext.subarray(HEADER_BYTES).includes(fs.readFileSync(plain).subarray(0, 32))).toBe(false);

    await decryptBackupFile(encrypted, recovered, key);
    expect(fs.readFileSync(recovered).equals(fs.readFileSync(plain))).toBe(true);
    expect(await sha256File(recovered)).toBe(await sha256File(plain));
  });

  test('rejects the wrong key and tampered ciphertext/auth tag', async () => {
    const key = makeKey();
    await encryptBackupFile(plain, encrypted, key);
    await expect(decryptBackupFile(encrypted, recovered, makeKey())).rejects.toThrow();
    const ciphertext = fs.readFileSync(encrypted);
    ciphertext[HEADER_BYTES] = (ciphertext[HEADER_BYTES] + 1) % 256;
    fs.writeFileSync(encrypted, ciphertext);
    await expect(decryptBackupFile(encrypted, recovered, key)).rejects.toThrow();
  });

  test('rejects invalid key material and truncated archives', async () => {
    expect(() => decodeBackupKey('not-a-32-byte-key')).toThrow(/32 bytes/);
    fs.writeFileSync(encrypted, Buffer.alloc(HEADER_BYTES - 1));
    await expect(decryptBackupFile(encrypted, recovered, makeKey())).rejects.toThrow(/too small|truncated/i);
  });
});
