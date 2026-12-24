/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '../../..');
const policy = JSON.parse(fs.readFileSync(path.join(repoRoot, 'deploy/backup-policy.example.json'), 'utf8'));
const schedule = JSON.parse(fs.readFileSync(path.join(repoRoot, 'deploy/backup-schedule.example.json'), 'utf8'));
const models = require('../../../src/models');
const { JOB_SCHEDULES } = require('../../../src/services/jobs.service');

describe('OPS-4 backup policy and restore safety', () => {
  test('defines ownership, retention, RPO/RTO, and backup failure alerts', () => {
    expect(policy.owner).toMatch(/on-call/i);
    expect(policy.managedContinuousBackup).toMatchObject({
      required: true,
      pitrWindowDays: 7,
      retentionDays: 35,
      rpoMinutes: 5,
      rtoMinutes: 60,
    });
    expect(policy.portableEncryptedArchive).toMatchObject({
      retentionDays: 35,
      encryption: expect.stringContaining('AES-256-GCM'),
      runner: 'scripts/backup-mongo.js',
    });
    expect(JOB_SCHEDULES['backup:mongodb']).toMatchObject({ intervalSeconds: 86400 });
    expect(policy.alerts).toMatchObject({
      backupFailed: 'ZimTourismBackupFailed',
      backupStale: 'ZimTourismBackupStale',
      staleAfterHours: 25,
    });
  });

  test('lists every current application collection exactly once', () => {
    const modelCollections = Object.values(models)
      .map((model) => model.collection.collectionName)
      .sort();
    const required = [...policy.requiredCollections].sort();
    expect(new Set(required).size).toBe(required.length);
    expect(required).toEqual(modelCollections);
    expect(required).toEqual(
      expect.arrayContaining([
        'auditevents',
        'bookings',
        'payments',
        'refunds',
        'ledgerentries',
        'notifications',
        'deletionbatches',
        'restorerequests',
        'auditevents',
      ])
    );
  });

  test('separates backup execution from the API worker schedule and requires a disposable restore suffix', () => {
    expect(schedule.jobs.map((job) => job.name)).toEqual(['backup:mongodb', 'restore-rehearsal']);
    expect(schedule.jobs[0].command).toContain('scripts/backup-mongo.js');
    expect(schedule.jobs[1].command).toContain('scripts/restore-backup.js');
    const restore = fs.readFileSync(path.join(repoRoot, 'scripts/restore-backup.js'), 'utf8');
    expect(restore).toContain('_restore_drill');
    expect(restore).toContain('ciphertext.sha256');
    expect(restore).toContain('restore-verify.js');
    const drill = fs.readFileSync(path.join(repoRoot, 'scripts/restore-drill.sh'), 'utf8');
    expect(drill).toContain('restore-verify.js');
    const env = fs.readFileSync(path.join(repoRoot, 'deploy/backup.env.example'), 'utf8');
    expect(env).toContain('BACKUP_ENCRYPTION_KEY=CHANGE_ME');
    expect(env).not.toMatch(/BEGIN.*PRIVATE KEY/);
  });

  test('backup runner script refuses wrong-database, missing-key, and unsafe output paths', () => {
    const backup = fs.readFileSync(path.join(repoRoot, 'scripts/backup-mongo.js'), 'utf8');
    expect(backup).toContain('BACKUP_MONGODB_URL');
    expect(backup).toContain('BACKUP_ENCRYPTION_KEY');
    expect(backup).toContain('BACKUP_OUTPUT_DIR must be outside the repository');
    expect(backup).toContain('backup:mongodb');
    const verify = fs.readFileSync(path.join(repoRoot, 'scripts/restore-verify.js'), 'utf8');
    expect(verify).toContain('model.collection.dropIndexes');
    expect(verify).toContain('model.createIndexes');
    expect(verify).toContain('/ready');
    expect(verify).toContain('AuditEvent.create');
  });
});
