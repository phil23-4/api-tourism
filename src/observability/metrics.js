const crypto = require('crypto');
const client = require('prom-client');
const mongoose = require('mongoose');
const config = require('../config/config');
const logger = require('../config/logger');
const { JobHeartbeat } = require('../models');
const { JOB_SCHEDULES } = require('../services/jobs.service');
const { countWorkerBacklog } = require('../services/workerBacklog.service');

const register = new client.Registry();
client.collectDefaultMetrics({ register, prefix: 'zim_tourism_' });

const httpRequestsTotal = new client.Counter({
  name: 'zim_tourism_http_requests_total',
  help: 'Total HTTP requests handled by the API',
  labelNames: ['method', 'route', 'status_code'],
  registers: [register],
});

const httpRequestDuration = new client.Histogram({
  name: 'zim_tourism_http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

const databaseReady = new client.Gauge({
  name: 'zim_tourism_database_ready',
  help: '1 when the last readiness check found MongoDB available, 0 otherwise',
  registers: [register],
});

const jobLastSuccess = new client.Gauge({
  name: 'zim_tourism_job_last_success_timestamp_seconds',
  help: 'Unix timestamp of the last successful maintenance job run',
  labelNames: ['job'],
  registers: [register],
});

const jobBacklogItems = new client.Gauge({
  name: 'zim_tourism_job_backlog_items',
  help: 'Current retryable or unclaimed work items for each worker job',
  labelNames: ['job'],
  registers: [register],
});

const jobDeadLetterItems = new client.Gauge({
  name: 'zim_tourism_job_dead_letter_items',
  help: 'Current permanently failed or manually retryable work items for each worker job',
  labelNames: ['job'],
  registers: [register],
});

const jobExpectedIntervalSeconds = new client.Gauge({
  name: 'zim_tourism_job_expected_interval_seconds',
  help: 'Expected interval between worker job runs in seconds',
  labelNames: ['job'],
  registers: [register],
});

/**
 * Bound-cardinality route label. Express route paths keep parameter names
 * (`/v1/tours/:tourId`), so IDs do not create new series. Unmatched requests
 * collapse to a single label.
 */
const routeLabel = (req) => {
  if (!req.route || !req.route.path) return 'unmatched';
  const base = (req.baseUrl || '').replace(/\/+$/, '');
  const path = req.route.path === '/' ? '' : req.route.path;
  return `${base}${path}` || '/';
};

const metricsMiddleware = (req, res, next) => {
  if (!config.metrics.enabled) return next();

  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const labels = {
      method: req.method,
      route: routeLabel(req),
      status_code: String(res.statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, Number(process.hrtime.bigint() - startedAt) / 1e9);
  });
  return next();
};

const tokenFromRequest = (req) => {
  const authorization = req.get ? req.get('authorization') : req.headers.authorization;
  if (authorization && /^Bearer\s+/i.test(authorization)) {
    return authorization.replace(/^Bearer\s+/i, '');
  }
  return req.get ? req.get('x-metrics-token') : req.headers['x-metrics-token'];
};

const isMetricsAuthorized = (provided, expected) => {
  if (!provided || !expected) return false;
  const providedBuffer = Buffer.from(String(provided));
  const expectedBuffer = Buffer.from(String(expected));
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(providedBuffer, expectedBuffer);
};

const refreshJobMetrics = async () => {
  if (mongoose.connection.readyState !== 1) return;

  try {
    const [heartbeats, backlog] = await Promise.all([JobHeartbeat.find().lean(), countWorkerBacklog()]);
    jobLastSuccess.reset();
    jobBacklogItems.reset();
    jobDeadLetterItems.reset();
    jobExpectedIntervalSeconds.reset();
    heartbeats.forEach((heartbeat) => {
      jobLastSuccess.set(
        { job: heartbeat.name },
        heartbeat.lastSuccessAt ? new Date(heartbeat.lastSuccessAt).getTime() / 1000 : 0
      );
    });
    Object.entries(JOB_SCHEDULES).forEach(([name, schedule]) => {
      jobExpectedIntervalSeconds.set({ job: name }, schedule.intervalSeconds);
    });
    Object.entries(backlog.backlog).forEach(([name, count]) => jobBacklogItems.set({ job: name }, count));
    Object.entries(backlog.deadLetters).forEach(([name, count]) => jobDeadLetterItems.set({ job: name }, count));
  } catch (error) {
    logger.warn('Unable to refresh job heartbeat metrics', { error: error.message });
  }
};

const metricsEndpoint = async (req, res, next) => {
  if (!config.metrics.enabled) return next();

  if (config.metrics.token && !isMetricsAuthorized(tokenFromRequest(req), config.metrics.token)) {
    return res.status(401).json({ code: 401, errorCode: 'UNAUTHORIZED', message: 'Unauthorized' });
  }

  await refreshJobMetrics();
  res.set('Content-Type', register.contentType);
  return res.send(await register.metrics());
};

const setDatabaseReady = (ready) => {
  databaseReady.set(ready ? 1 : 0);
};

module.exports = {
  register,
  metricsMiddleware,
  metricsEndpoint,
  routeLabel,
  isMetricsAuthorized,
  refreshJobMetrics,
  setDatabaseReady,
  httpRequestsTotal,
  httpRequestDuration,
  databaseReady,
  jobLastSuccess,
  jobBacklogItems,
  jobDeadLetterItems,
  jobExpectedIntervalSeconds,
};
