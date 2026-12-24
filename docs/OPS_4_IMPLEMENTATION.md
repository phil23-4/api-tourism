# OPS-4 implementation notes

Date: 2026-12-25

This change implements the repository automation, policy, and local rehearsal
for `OPS-4` (backup, point-in-time recovery, and restore rehearsal) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

Production enablement on the managed MongoDB cluster and a rehearsal from a
real production-like staging backup are operator gates because this environment
has no production credentials. The local rehearsal below exercises the same
encrypted archive and verification code against a seeded replica-set database.

## Policy, ownership, RPO/RTO, retention, and alerts

[deploy/backup-policy.example.json](../deploy/backup-policy.example.json) records
the policy:

| Item | Target |
| --- | --- |
| Owner | Database/platform on-call, with a named recovery commander during an incident |
| Managed continuous backup/PITR | Required on the production replica set; 7-day PITR window |
| Retention | 35 days for managed backups and the encrypted offsite archive |
| RPO | ≤ 5 minutes via managed continuous backup/PITR |
| RTO | ≤ 60 minutes |
| Portable archive | Daily at 02:30 UTC, AES-256-GCM, separate backup/object-store account or encrypted mount, 35-day lifecycle |
| Rehearsal | Monthly and before launch, into a disposable database ending `_restore_drill` |

The policy lists all 59 current application model collections (including
bookings, payments, refunds, ledger entries, audit events, deletion batches,
restore requests, notifications, and operational collections). The schedule is
in [deploy/backup-schedule.example.json](../deploy/backup-schedule.example.json);
the backup runner is a separate platform task, not one of the 11
`scripts/run-worker.js` jobs.

`backup:mongodb` is registered in `JOB_SCHEDULES` for job-health visibility and
has two explicit alerts in `monitoring/alerts.yml`:

- `ZimTourismBackupFailed` — dead-letter/failed heartbeat for `backup:mongodb`;
- `ZimTourismBackupStale` — no successful heartbeat for more than 25 hours or
  the metric is absent.

Both route through the OPS-3 Alertmanager on-call receiver. See
[monitoring/README.md](../monitoring/README.md).

## Credential separation and restore permissions

- The backup reader uses `BACKUP_MONGODB_URL`, a dedicated least-privilege
  account separate from the application `MONGODB_URL` user. The runner refuses
  to use the exact application URL unless an explicit local override is set.
- `BACKUP_STATUS_MONGODB_URL` is a small jobheartbeat-only writer (or the app
  URL in an approved setup). It is used only for backup health, not for
  data access.
- Archives are encrypted with `BACKUP_ENCRYPTION_KEY` from the managed secret
  store (32 bytes: base64 or 64 hex). The key is never written into the archive
  or repository. `BACKUP_ENCRYPTION_KEY_ID` is recorded in every manifest so
  old keys can be retained while their archives exist.
- The encrypted archive and manifest go to `BACKUP_OUTPUT_DIR`, which must be a
  separate backup/object-store account or encrypted mount **outside the
  repository**. The runner refuses an in-repository or existing artifact path.
- The restore operator/break-glass path holds `BACKUP_ENCRYPTION_KEY`,
  `BACKUP_MANIFEST`, and `RESTORE_DRILL_URL`. Restore targets must end in
  `_restore_drill`; the source database is refused as target. Production
  restore requires explicit `RESTORE_DRILL_ALLOW_PRODUCTION=true`; the default
  restore drops the disposable target after verification. The target is kept
  for inspection only on failure or when `RESTORE_DRILL_KEEP=true`.
- Missing/unknown environment values, invalid key length, checksum mismatch,
  wrong encryption key, or invalid manifest fields fail closed.

## Encrypted backup runner

`scripts/backup-mongo.js` (`yarn backup:mongodb`) runs on the separate platform
schedule with the values in [deploy/backup.env.example](../deploy/backup.env.example).
It:

1. runs `mongodump --archive --gzip` with the dedicated backup-reader URL;
2. computes the plaintext SHA-256 and byte count;
3. encrypts with AES-256-GCM using a fresh random 12-byte IV and 16-byte auth
   tag, writing `[magic][iv][tag][ciphertext]` (`src/utils/backupCrypto.js`);
4. writes an atomic manifest with backup id, timestamps, source database,
   archive/ciphertext checksums and sizes, encryption/key id, retention,
   destination label, and tool;
5. records the `backup:mongodb` heartbeat (succeeded/failed, items, summary);
6. leaves the encrypted artifact + manifest together under an idempotent,
   non-overwriting name; a partial ciphertext is removed on failure.

`BACKUP_OUTPUT_DIR` must not be inside the repository; production deployment
must attach a separate encrypted object-store/account path with retention and
access controls. The policy defines 35-day retention.

## Restore rehearsal and verification

`scripts/restore-backup.js` (`yarn restore:backup`) reads an encrypted backup
manifest, validates its ciphertext/checksum and decrypted archive checksum/size,
decrypts to a temporary path, and maps the source namespace into a new
`*_restore_drill` database with `mongorestore --drop`. It then runs
`scripts/restore-verify.js`:

- verifies all 59 model collections exist;
- captures the restored indexes, drops every non-`_id` index on the disposable
  copy, calls `model.createIndexes()` for every model, and compares every index
  key plus unique/partialFilterExpression/TTL/sparse/collation options;
- starts the real Express app in-process, calls `GET /ready`, and requires 200;
- creates, reads, updates, and deletes a representative `AuditEvent`;
- returns elapsed time and document counts, then drops the disposable target.

`scripts/restore-drill.sh` retains its live-source dump flow, but now also runs
the same app/index/read-write verification before dropping the target. It
supports `RESTORE_DRILL_KEEP=1` for investigation and has a diagnostic-only
`RESTORE_DRILL_SKIP_VERIFY=1`; a release rehearsal must not skip verification.

## Local rehearsal evidence

On 2026-12-24T21:43:03Z (2026-12-25 local time), a local synthetic
production-like database seeded with the Zimbabwe demo content was backed up
using the real mongodump/encryption path and restored through the encrypted
backup flow:

- source: `api_tourism_ops4_rehearsal_source` — 59 collections, including 10
  users, 10 profiles, 10 destinations, 23 attractions, 18 tours, 100 reviews;
- backup id `zim-tourism-20261224T214303641Z-bec2cefc`; archive 26,318 bytes,
  ciphertext 26,354 bytes, AES-256-GCM key id `ops4-rehearsal-v1`;
- restored to new `api_tourism_ops4_restore_drill` database;
- **restore elapsed 11,710 ms**; verification elapsed 5,066 ms;
- **archive age/data-loss window at restore: 20 s** (the archive was the
  recoverable point; real staging must record its chosen PITR timestamp);
- 59 collections verified, **341 indexes rebuilt and verified**, `/ready` 200,
  representative AuditEvent create/read/update/delete passed;
- the disposable target was dropped after verification.

The sanitized result is committed as
[ops4-restore-rehearsal-result.json](./ops4-restore-rehearsal-result.json). The
updated live-source `restore-drill.sh` additionally passed in 12 s against the
same local seeded database (59 collections, 341 indexes, `/ready`, read/write),
then dropped the target.

This evidence is explicitly **local synthetic**, not a real production backup.
The real staging rehearsal must use the managed PITR/real production-like
backup, record its elapsed time and data-loss window, and be appended to the
policy record before launch.

## Verification

Run on 2026-12-25 with Node.js 26 and isolated MongoDB:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 117 suites / 796 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier on changed JS and `git diff --check` | Passed |
| `yarn backup:mongodb` local rehearsal | Manifest, checksum, encrypted archive, heartbeat succeeded |
| `yarn restore:backup` local rehearsal | 59 collections, 341 indexes, `/ready` 200, read/write, 11,710 ms restore, 20 s data-loss window |
| Updated `restore-drill.sh` local run | Passed in 12 s, index/app/read-write verification included |
| Backup policy/collection coverage test | All 59 current model collections listed exactly once |

New tests: `tests/unit/utils/backupCrypto.test.js` and
`tests/unit/config/backupPolicy.test.js` (plus extended monitoring expectations).

## Operator gates before launch

1. Enable managed MongoDB continuous backup/PITR on the production replica set
   (7-day PITR window, 35-day retention) and confirm provider backup alerts route
   to the on-call destination.
2. Create separate backup-reader, heartbeat-writer, and restore-operator
   credentials; store `BACKUP_ENCRYPTION_KEY` only in the managed secret store and
   attach the separate encrypted object-store destination.
3. Register the daily `backup:mongodb` platform task; confirm successful
   `ZimTourismBackupFailed`/`ZimTourismBackupStale` alert behavior and a failed
   backup page.
4. Run the restore rehearsal from a real production-like staging backup, attach
   elapsed time and data-loss window, then promote the documented results.
5. Keep the local evidence as harness validation only; it does not replace the
   real-backup rehearsal.
