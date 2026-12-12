const setupTestDB = require('../../utils/setupTestDB');
const { JobHeartbeat } = require('../../../src/models');
const { recordJobSuccess, recordJobFailure } = require('../../../src/utils/jobHeartbeat');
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

  test('exports the last successful run to the metrics registry', async () => {
    await recordJobSuccess('reconcile-soft-deletes');
    await refreshJobMetrics();

    expect(await register.metrics()).toMatch(
      /zim_tourism_job_last_success_timestamp_seconds\{job="reconcile-soft-deletes"\}/
    );
  });
});
