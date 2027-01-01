/* eslint-disable no-console, no-restricted-syntax, no-await-in-loop, security/detect-non-literal-fs-filename, security/detect-non-literal-regexp */
const fs = require('fs');
const nodePath = require('path');
const http = require('http');
const https = require('https');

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

const raw = (process.env.VAL1_BASE_URL || '').replace(/\/+$/, '');
if (!raw) {
  console.error('VAL1_BASE_URL is required (for example https://staging-api.example.com)');
  process.exit(2);
}
let base;
try {
  base = new URL(raw);
} catch (error) {
  console.error(`VAL1_BASE_URL is not a valid URL: ${error.message}`);
  process.exit(2);
}
const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
const isLocal = base.protocol === 'http:' && localHosts.has(base.hostname);
if (base.protocol !== 'https:' && !isLocal) {
  console.error('VAL1_BASE_URL must use HTTPS; plain HTTP is allowed only for local rehearsals');
  process.exit(2);
}
if (isLocal && process.env.VAL1_ALLOW_LOCAL_REHEARSAL !== 'true') {
  console.error('Set VAL1_ALLOW_LOCAL_REHEARSAL=true to probe a local HTTP rehearsal server');
  process.exit(2);
}
if (String(process.env.VAL1_ENVIRONMENT || '').toLowerCase() === 'production') {
  console.error('VAL-1 is a staging validation. Refusing VAL1_ENVIRONMENT=production');
  process.exit(2);
}

const timeoutMs = Number(process.env.VAL1_REQUEST_TIMEOUT_MS || 15000);
const request = ({ path, method = 'GET', headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const url = new URL(path, `${base.origin}/`);
    const transport = url.protocol === 'https:' ? https : http;
    const requestHeaders = { Accept: 'application/json', ...headers };
    if (body !== null) requestHeaders['Content-Type'] = requestHeaders['Content-Type'] || 'application/json';
    const req = transport.request(url, { method, headers: requestHeaders, timeout: timeoutMs }, (response) => {
      let rawBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        rawBody += chunk;
      });
      response.on('end', () => {
        let json = null;
        try {
          json = rawBody ? JSON.parse(rawBody) : null;
        } catch (error) {
          json = null;
        }
        resolve({ statusCode: response.statusCode, headers: response.headers, body: json, text: rawBody });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`Request timeout after ${timeoutMs}ms: ${path}`)));
    req.on('error', reject);
    if (body !== null) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });

const checks = [];
const record = async (id, fn, { optional = false } = {}) => {
  const started = Date.now();
  try {
    const details = await fn();
    checks.push({ id, status: 'passed', durationMs: Date.now() - started, details });
    return details;
  } catch (error) {
    checks.push({
      id,
      status: optional ? 'failed-optional' : 'failed',
      durationMs: Date.now() - started,
      error: error.message,
    });
    return null;
  }
};
const skip = (id, reason) => checks.push({ id, status: 'skipped', reason });
const expectStatus = (response, expected, label) => {
  if (response.statusCode !== expected) {
    throw new Error(`${label} returned HTTP ${response.statusCode}; expected ${expected}`);
  }
};
const metricValue = (text, name, job) => {
  const escapedJob = job ? job.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null;
  const pattern = escapedJob
    ? new RegExp(`^${name}\\{job="${escapedJob}"\\}\\s+([0-9.eE+-]+)$`, 'm')
    : new RegExp(`^${name}\\s+([0-9.eE+-]+)$`, 'm');
  const match = text.match(pattern);
  return match ? Number(match[1]) : null;
};

const run = async () => {
  const startedAt = new Date();
  const report = {
    schemaVersion: 1,
    phase: 'VAL-1',
    kind: 'staging-live-probe',
    generatedAt: startedAt.toISOString(),
    environment: process.env.VAL1_ENVIRONMENT || 'staging',
    operator: process.env.VAL1_OPERATOR || null,
    candidate: process.env.VAL1_CANDIDATE_RELEASE || process.env.VAL1_CANDIDATE_SHA || null,
    baseUrl: `${base.protocol}//${base.host}`,
    checks: [],
    notes: [
      'This probe covers live infrastructure, readiness, security headers, public read, scheduler heartbeats, metrics, and optional Alertmanager visibility.',
      'Provider, auth-expanded, data-write, messaging, and restore scenarios must be recorded against the reviewed VAL-1 matrix/runbook.',
    ],
  };

  await record('http.liveness', async () => {
    const response = await request({ path: '/health' });
    expectStatus(response, 200, '/health');
    if (!response.body || response.body.status !== 'ok') throw new Error('/health did not return status=ok');
    if (!response.headers['x-request-id']) throw new Error('/health response is missing X-Request-Id');
    return {
      status: response.body.status,
      uptimeSeconds: response.body.uptime,
      responseRequestId: response.headers['x-request-id'],
      durationMs: response.durationMs || undefined,
    };
  });
  await record('http.readiness', async () => {
    const response = await request({ path: '/ready' });
    expectStatus(response, 200, '/ready');
    if (!response.body || response.body.status !== 'ok' || response.body.database !== 'connected') {
      throw new Error('/ready did not report status=ok database=connected');
    }
    return { status: response.body.status, database: response.body.database };
  });
  await record('http.security_headers', async () => {
    const response = await request({ path: '/health' });
    expectStatus(response, 200, '/health');
    const missing = [];
    if (response.headers['x-content-type-options'] !== 'nosniff') missing.push('x-content-type-options');
    if (!response.headers['x-frame-options']) missing.push('x-frame-options');
    if (response.headers['x-powered-by']) missing.push('x-powered-by-must-be-absent');
    if (!isLocal && !response.headers['strict-transport-security']) missing.push('strict-transport-security');
    if (missing.length) throw new Error(`Missing/unsafe headers: ${missing.join(', ')}`);
    return {
      hsts: response.headers['strict-transport-security'] || null,
      contentTypeOptions: response.headers['x-content-type-options'] || null,
      frameOptions: response.headers['x-frame-options'] || null,
      poweredBy: response.headers['x-powered-by'] || null,
    };
  });
  await record('api.anonymous_protected_route_rejected', async () => {
    const response = await request({ path: '/v1/auth/sessions' });
    if (response.statusCode !== 401)
      throw new Error(`Anonymous /v1/auth/sessions returned HTTP ${response.statusCode}; expected 401`);
    if (!response.body || response.body.errorCode !== 'UNAUTHORIZED') {
      throw new Error('Anonymous protected route did not return the stable UNAUTHORIZED error');
    }
    return { statusCode: response.statusCode, errorCode: response.body.errorCode };
  });
  await record('api.public_read', async () => {
    const response = await request({ path: '/v1/tours?limit=1' });
    expectStatus(response, 200, '/v1/tours');
    if (!response.body || response.body.status !== 'success' || !response.body.tour) {
      throw new Error('Public tour read did not return the documented success envelope');
    }
    const results = Array.isArray(response.body.tour.results) ? response.body.tour.results : [];
    return {
      statusCode: response.statusCode,
      returnedTours: results.length,
      totalResults: response.body.tour.totalResults === undefined ? null : response.body.tour.totalResults,
    };
  });

  if (process.env.VAL1_CHECK_HTTP_REDIRECT === 'true' && !isLocal) {
    await record('http.https_redirect', async () => {
      const target = new URL('/health', `http://${base.host}`);
      const response = await new Promise((resolve, reject) => {
        const req = http.get(target, { timeout: timeoutMs }, (res) => {
          res.resume();
          resolve({ statusCode: res.statusCode, location: res.headers.location });
        });
        req.on('timeout', () => req.destroy(new Error('HTTP redirect probe timed out')));
        req.on('error', reject);
      });
      if (![301, 308].includes(response.statusCode) || !String(response.location || '').startsWith('https://')) {
        throw new Error(`HTTP /health returned ${response.statusCode} without an HTTPS redirect`);
      }
      return response;
    });
  } else {
    skip('http.https_redirect', 'Set VAL1_CHECK_HTTP_REDIRECT=true for an internet-facing HTTPS staging endpoint');
  }

  const metricsToken = process.env.VAL1_METRICS_TOKEN;
  if (metricsToken) {
    const metrics = await record('operations.metrics', async () => {
      const response = await request({ path: '/metrics', headers: { Authorization: `Bearer ${metricsToken}` } });
      expectStatus(response, 200, '/metrics');
      if (!/text\/plain|openmetrics/i.test(response.headers['content-type'] || '')) {
        throw new Error('/metrics did not return Prometheus text format');
      }
      const { text } = response;
      const readyValue = metricValue(text, 'zim_tourism_database_ready');
      if (readyValue !== 1) throw new Error(`zim_tourism_database_ready=${readyValue}; expected 1`);
      const expectedJobs = JOB_NAMES.filter(
        (name) => metricValue(text, 'zim_tourism_job_expected_interval_seconds', name) !== null
      );
      const missingJobs = JOB_NAMES.filter((name) => !expectedJobs.includes(name));
      if (missingJobs.length) throw new Error(`Missing expected job interval metrics: ${missingJobs.join(', ')}`);
      const missingHeartbeat = JOB_NAMES.filter((name) => {
        const value = metricValue(text, 'zim_tourism_job_last_success_timestamp_seconds', name);
        return value === null || value <= 0;
      });
      if (missingHeartbeat.length && process.env.VAL1_REQUIRE_JOB_HEARTBEATS !== 'false') {
        throw new Error(`Missing successful scheduler heartbeats: ${missingHeartbeat.join(', ')}`);
      }
      if (!text.includes('zim_tourism_http_requests_total')) throw new Error('HTTP request counter metric is missing');
      if (!text.includes('zim_tourism_http_request_duration_seconds_bucket'))
        throw new Error('HTTP latency histogram metric is missing');
      return {
        databaseReady: readyValue,
        expectedJobSeries: expectedJobs.length,
        missingHeartbeatJobs: missingHeartbeat,
        httpMetricsPresent: true,
      };
    });
    if (!metrics) process.exitCode = 1;
  } else if (process.env.VAL1_REQUIRE_OPERATIONS === 'true') {
    await record('operations.metrics', async () => {
      throw new Error('VAL1_METRICS_TOKEN must be configured for operations validation');
    });
    process.exitCode = 1;
  } else {
    skip('operations.metrics', 'VAL1_METRICS_TOKEN was not supplied');
  }

  const adminToken = process.env.VAL1_ADMIN_TOKEN;
  if (adminToken) {
    const jobs = await record('operations.scheduler_heartbeats', async () => {
      const response = await request({ path: '/v1/admin/jobs', headers: { Authorization: `Bearer ${adminToken}` } });
      expectStatus(response, 200, '/v1/admin/jobs');
      const jobsList = response.body && Array.isArray(response.body.jobs) ? response.body.jobs : [];
      if (!jobsList.length) throw new Error('/v1/admin/jobs returned no jobs');
      const names = new Set(jobsList.map((job) => job.name));
      const missing = JOB_NAMES.filter((name) => !names.has(name));
      if (missing.length) throw new Error(`Jobs endpoint is missing registered jobs: ${missing.join(', ')}`);
      const unhealthy = jobsList
        .filter((job) => ['stale', 'degraded', 'never_run'].includes(job.status))
        .map((job) => `${job.name}:${job.status}`);
      if (unhealthy.length && process.env.VAL1_REQUIRE_JOBS_HEALTHY !== 'false') {
        throw new Error(`Scheduler jobs not healthy: ${unhealthy.join(', ')}`);
      }
      return { checkedAt: response.body.checkedAt, summary: response.body.summary, unhealthy };
    });
    if (!jobs) process.exitCode = 1;
  } else if (process.env.VAL1_REQUIRE_OPERATIONS === 'true') {
    await record('operations.scheduler_heartbeats', async () => {
      throw new Error('VAL1_ADMIN_TOKEN must be configured for operations validation');
    });
    process.exitCode = 1;
  } else {
    skip('operations.scheduler_heartbeats', 'VAL1_ADMIN_TOKEN was not supplied');
  }

  const alertmanagerUrl = (process.env.VAL1_ALERTMANAGER_URL || '').replace(/\/+$/, '');
  if (alertmanagerUrl) {
    await record('operations.alertmanager_visibility', async () => {
      const headers = { Accept: 'application/json' };
      if (process.env.VAL1_ALERTMANAGER_TOKEN) headers.Authorization = `Bearer ${process.env.VAL1_ALERTMANAGER_TOKEN}`;
      const response = await request({ path: `${alertmanagerUrl}/api/v2/alerts`, headers });
      expectStatus(response, 200, 'Alertmanager /api/v2/alerts');
      const alerts = Array.isArray(response.body) ? response.body : [];
      const active = alerts.filter((alert) => !alert.status || alert.status.state === 'active');
      const expected = process.env.VAL1_EXPECTED_ALERT;
      const matching = expected ? active.filter((alert) => alert.labels && alert.labels.alertname === expected) : active;
      if (expected && !matching.length) throw new Error(`Expected active alert '${expected}' was not found in Alertmanager`);
      return { activeCount: active.length, matchingExpectedAlert: expected ? matching.length : null };
    });
  } else {
    skip('operations.alertmanager_visibility', 'VAL1_ALERTMANAGER_URL was not supplied');
  }

  report.completedAt = new Date().toISOString();
  report.durationMs = Date.now() - startedAt.getTime();
  report.checks = checks;
  report.summary = checks.reduce((summary, check) => ({ ...summary, [check.status]: (summary[check.status] || 0) + 1 }), {});
  report.ok = !checks.some((check) => check.status === 'failed' || check.status === 'failed-optional');

  if (process.env.VAL1_REPORT_PATH) {
    const reportPath = nodePath.resolve(process.env.VAL1_REPORT_PATH);
    fs.mkdirSync(nodePath.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
};

run().catch((error) => {
  console.error(`VAL-1 staging probe failed: ${error.message}`);
  process.exit(1);
});
