const setupTestDB = require('../../utils/setupTestDB');
const { JobHeartbeat, Notification } = require('../../../src/models');
const { recordJobSuccess, recordJobFailure, recordJobRun } = require('../../../src/utils/jobHeartbeat');
const { refreshJobMetrics, register } = require('../../../src/observability/metrics');

setupTestDB();

describe('job heartbeat', () => {
  test('records success and failure timestamps', async () => {
    await recordJobSuccess('purge-deleted');

    let heartbeat = await JobHeartbeat.findOne({ name: 'purge-deleted' });
    expect(heartbeat.lastSuccessAt).toBeInstanceOf(Date);
    expect(heartbeat.lastError).toBeNull();

    await recordJobFailure('purge-deleted', new Error('disk full'));

    heartbeat = await JobHeartbeat.findOne({ name: 'purge-deleted' });
    expect(heartbeat.lastErrorAt).toBeInstanceOf(Date);
    expect(heartbeat.lastError).toBe('disk full');
  });

  test('records claimed, retrying, dead-lettered, and stale counts and treats item failures as failed', async () => {
    await recordJobRun('operations:process', {
      claimed: 4,
      succeeded: 2,
      failed: 1,
      retrying: 1,
      deadLettered: 1,
      stale: 2,
    });
    const heartbeat = await JobHeartbeat.findOne({ name: 'operations:process' });
    expect(heartbeat).toMatchObject({
      itemsClaimed: 4,
      itemsChecked: 4,
      itemsSucceeded: 2,
      itemsFailed: 1,
      itemsRetrying: 1,
      itemsDeadLettered: 1,
      staleWorkCount: 2,
      lastRunStatus: 'failed',
      lastSuccessAt: null,
    });
    expect(heartbeat.lastError).toContain('1 item(s) failed');
  });

  test('exports the last successful run and worker backlog/dead-letter gauges', async () => {
    await recordJobSuccess('reconcile-soft-deletes');
    await Notification.create([
      {
        type: 'system.generic',
        recipient: 'pending@example.com',
        template: 'system.generic',
        dedupeKey: 'ops2:metrics:pending',
        status: 'pending',
        nextAttemptAt: new Date(Date.now() - 1000),
      },
      {
        type: 'system.generic',
        recipient: 'failed@example.com',
        template: 'system.generic',
        dedupeKey: 'ops2:metrics:failed',
        status: 'failed',
      },
    ]);
    await refreshJobMetrics();

    const text = await register.metrics();
    expect(text).toMatch(/zim_tourism_job_last_success_timestamp_seconds\{job="reconcile-soft-deletes"\}/);
    expect(text).toMatch(/zim_tourism_job_backlog_items\{job="notifications:send"\} 1/);
    expect(text).toMatch(/zim_tourism_job_dead_letter_items\{job="notifications:send"\} 1/);
    expect(text).toMatch(/zim_tourism_job_expected_interval_seconds\{job="notifications:send"\} 60/);
  });
});
