/* eslint-disable security/detect-non-literal-fs-filename, no-restricted-syntax */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const repoRoot = path.resolve(__dirname, '../../..');
const JOB_NAMES = [
  'notifications:send',
  'expire-booking-holds',
  'notifications:schedule',
  'purge-deleted',
  'reconcile-soft-deletes',
  'reconcile-payments',
  'reconcile-ratings',
  'financial:integrity',
  'operations:process',
  'exports:process',
  'announcements:process',
  'webhooks:reclaim',
  'outbound-webhooks:deliver',
  'backup:mongodb',
];

const runProbe = (env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/val1-staging-probe.js'], {
      cwd: repoRoot,
      env,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });

const jsonResponse = (res, status, body, extraHeaders = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders });
  res.end(JSON.stringify(body));
};

describe('VAL-1 staging live probe', () => {
  let server;
  let baseUrl;
  let directory;

  beforeAll(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'val1-probe-'));
    server = http.createServer((req, res) => {
      const headers = {
        'x-request-id': 'val1-request-id',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
      };
      if (req.url.startsWith('/health')) return jsonResponse(res, 200, { status: 'ok', uptime: 12 }, headers);
      if (req.url.startsWith('/ready')) return jsonResponse(res, 200, { status: 'ok', database: 'connected' }, headers);
      if (req.url === '/v1/auth/sessions') {
        return jsonResponse(res, 401, { errorCode: 'UNAUTHORIZED', message: 'Unauthorized' }, headers);
      }
      if (req.url.startsWith('/v1/tours')) {
        return jsonResponse(
          res,
          200,
          { status: 'success', tour: { results: [{ id: 'tour-1' }], totalResults: 1 } },
          headers
        );
      }
      if (req.url.startsWith('/metrics') && req.headers.authorization === 'Bearer metrics-token') {
        const metricLines = ['# HELP val1 probe', 'zim_tourism_database_ready 1', 'zim_tourism_http_requests_total 3'];
        for (const job of JOB_NAMES) {
          metricLines.push(`zim_tourism_job_expected_interval_seconds{job="${job}"} 60`);
          metricLines.push(`zim_tourism_job_last_success_timestamp_seconds{job="${job}"} 1760000000`);
        }
        metricLines.push('zim_tourism_http_request_duration_seconds_bucket{le="+Inf"} 3');
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
        return res.end(`${metricLines.join('\n')}\n`);
      }
      if (req.url === '/v1/admin/jobs' && req.headers.authorization === 'Bearer admin-token') {
        return jsonResponse(res, 200, {
          status: 'success',
          checkedAt: new Date().toISOString(),
          summary: { healthy: JOB_NAMES.length },
          jobs: JOB_NAMES.map((name) => ({ name, status: 'healthy' })),
        });
      }
      return jsonResponse(res, 404, { errorCode: 'NOT_FOUND', message: 'Not found' });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('probes liveness, readiness, headers, metrics, and all scheduler heartbeats', async () => {
    const reportPath = path.join(directory, 'probe.json');
    const result = await runProbe({
      PATH: process.env.PATH,
      VAL1_BASE_URL: baseUrl,
      VAL1_ALLOW_LOCAL_REHEARSAL: 'true',
      VAL1_ENVIRONMENT: 'local-test',
      VAL1_METRICS_TOKEN: 'metrics-token',
      VAL1_ADMIN_TOKEN: 'admin-token',
      VAL1_REQUIRE_OPERATIONS: 'true',
      VAL1_REPORT_PATH: reportPath,
    });
    expect(result.status).toBe(0);
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    expect(report.ok).toBe(true);
    expect(report.summary.passed).toBe(7);
    expect(report.summary.skipped).toBe(2);
    expect(report.checks.find((check) => check.id === 'operations.metrics').details.expectedJobSeries).toBe(14);
    expect(report.checks.find((check) => check.id === 'operations.scheduler_heartbeats').details.summary).toEqual({
      healthy: 14,
    });
  });

  test('refuses production and unapproved HTTP targets', async () => {
    const production = await runProbe({
      PATH: process.env.PATH,
      VAL1_BASE_URL: 'https://staging.example.com',
      VAL1_ENVIRONMENT: 'production',
    });
    expect(production.status).toBe(2);
    expect(production.stderr).toContain('Refusing VAL1_ENVIRONMENT=production');

    const nonHttps = await runProbe({
      PATH: process.env.PATH,
      VAL1_BASE_URL: 'http://staging.example.com',
    });
    expect(nonHttps.status).toBe(2);
    expect(nonHttps.stderr).toContain('must use HTTPS');
  });
});
