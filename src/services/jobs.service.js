const httpStatus = require('http-status');
const { JobHeartbeat, JobLock } = require('../models');
const ApiError = require('../utils/ApiError');

const JOB_SCHEDULES = {
  'notifications:send': { intervalSeconds: 60, description: 'Send queued notifications' },
  'expire-booking-holds': { intervalSeconds: 60, description: 'Expire unpaid booking holds and release capacity' },
  'notifications:schedule': { intervalSeconds: 600, description: 'Enqueue booking reminders and review requests' },
  'purge-deleted': { intervalSeconds: 86400, description: 'Purge records past the deletion retention window' },
  'reconcile-soft-deletes': { intervalSeconds: 900, description: 'Retry failed or stale deletion batches' },
  'reconcile-payments': { intervalSeconds: 300, description: 'Reconcile stale payments, refunds, and ledger keys' },
  'reconcile-ratings': {
    intervalSeconds: 21600,
    description: 'Recompute cached Tour and Attraction ratings from reviews',
  },
  'financial:integrity': { intervalSeconds: 21600, description: 'Run the read-only financial integrity report' },
  'operations:process': { intervalSeconds: 60, description: 'Process bulk operations and expire approvals' },
  'exports:process': { intervalSeconds: 60, description: 'Generate export files and clean expired exports' },
  'announcements:process': { intervalSeconds: 60, description: 'Queue and send due announcements' },
  'webhooks:reclaim': { intervalSeconds: 60, description: 'Reclaim stale webhook processing leases' },
  'outbound-webhooks:deliver': {
    intervalSeconds: 60,
    description: 'Deliver signed outbound webhook events with retries',
  },
  'backup:mongodb': { intervalSeconds: 86400, description: 'Create encrypted offsite MongoDB archive backup' },
};

const JOB_STATUSES = ['healthy', 'running', 'stale', 'degraded', 'never_run'];

const toMillis = (value) => (value ? new Date(value).getTime() : null);

const deriveStatus = ({ heartbeat, schedule, lock, now }) => {
  if (lock && lock.expiresAt && new Date(lock.expiresAt).getTime() > now) return 'running';
  if (!heartbeat || (!heartbeat.lastSuccessAt && !heartbeat.lastErrorAt)) return 'never_run';
  const lastSuccess = toMillis(heartbeat.lastSuccessAt);
  const lastError = toMillis(heartbeat.lastErrorAt);
  if (lastError && (!lastSuccess || lastError > lastSuccess)) return 'degraded';
  if (!schedule || !schedule.intervalSeconds || !lastSuccess) return 'healthy';
  if (now - lastSuccess > schedule.intervalSeconds * 2 * 1000) return 'stale';
  return 'healthy';
};

const buildJob = ({ name, heartbeat, lock, now }) => {
  const schedule = JOB_SCHEDULES[name] || {};
  const intervalSeconds = schedule.intervalSeconds || null;
  const status = deriveStatus({ heartbeat, schedule, lock, now });
  const lastSuccessAt = heartbeat ? heartbeat.lastSuccessAt : null;
  const nextExpectedAt =
    intervalSeconds && lastSuccessAt ? new Date(new Date(lastSuccessAt).getTime() + intervalSeconds * 1000) : null;
  return {
    name,
    description: schedule.description || null,
    expectedIntervalSeconds: intervalSeconds,
    status,
    lastSuccessAt: lastSuccessAt || null,
    lastErrorAt: heartbeat ? heartbeat.lastErrorAt || null : null,
    lastError: heartbeat ? heartbeat.lastError || null : null,
    nextExpectedAt,
    overdue: status === 'stale',
    lastRunAt: heartbeat ? heartbeat.lastRunAt || null : null,
    lastRunStatus: heartbeat ? heartbeat.lastRunStatus || null : null,
    itemsChecked: heartbeat ? heartbeat.itemsChecked || 0 : 0,
    itemsClaimed: heartbeat ? heartbeat.itemsClaimed || 0 : 0,
    itemsSucceeded: heartbeat ? heartbeat.itemsSucceeded || 0 : 0,
    itemsFailed: heartbeat ? heartbeat.itemsFailed || 0 : 0,
    itemsRetrying: heartbeat ? heartbeat.itemsRetrying || 0 : 0,
    itemsDeadLettered: heartbeat ? heartbeat.itemsDeadLettered || 0 : 0,
    staleWorkCount: heartbeat ? heartbeat.staleWorkCount || 0 : 0,
    lastRunSummary: heartbeat ? heartbeat.lastRunSummary || null : null,
    lock: lock
      ? {
          owner: lock.owner,
          fencingToken: lock.fencingToken || 0,
          heartbeatAt: lock.heartbeatAt || null,
          expiresAt: lock.expiresAt,
          active: new Date(lock.expiresAt).getTime() > now,
          remainingMs: Math.max(0, new Date(lock.expiresAt).getTime() - now),
        }
      : null,
  };
};

const loadJobState = async () => {
  const [heartbeats, locks] = await Promise.all([
    JobHeartbeat.find().sort({ name: 1 }).lean(),
    JobLock.find().sort({ expiresAt: 1 }).lean(),
  ]);
  const now = Date.now();
  const heartbeatByName = new Map(heartbeats.map((heartbeat) => [heartbeat.name, heartbeat]));
  const lockByName = new Map(locks.map((lock) => [lock.key, lock]));
  const names = new Set([
    ...Object.keys(JOB_SCHEDULES),
    ...heartbeats.map((item) => item.name),
    ...locks.map((item) => item.key),
  ]);
  const jobs = [...names]
    .sort()
    .map((name) => buildJob({ name, heartbeat: heartbeatByName.get(name), lock: lockByName.get(name), now }));
  return { jobs, locks, now };
};

const listJobs = async ({ status } = {}) => {
  const { jobs, locks, now } = await loadJobState();
  const filtered = status ? jobs.filter((job) => job.status === status) : jobs;
  const summary = jobs.reduce((result, job) => ({ ...result, [job.status]: (result[job.status] || 0) + 1 }), {});
  return {
    checkedAt: new Date(now),
    summary,
    jobs: filtered,
    locks: locks.map((lock) => ({
      key: lock.key,
      owner: lock.owner,
      expiresAt: lock.expiresAt,
      active: new Date(lock.expiresAt).getTime() > now,
      remainingMs: Math.max(0, new Date(lock.expiresAt).getTime() - now),
      createdAt: lock.createdAt,
    })),
  };
};

const getJob = async (name) => {
  const { jobs, locks, now } = await loadJobState();
  const job = jobs.find((entry) => entry.name === name);
  if (!job) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Job not found', true, '', 'JOB_NOT_FOUND');
  }
  return {
    checkedAt: new Date(now),
    job,
    locks: locks
      .filter((lock) => lock.key === name)
      .map((lock) => ({
        key: lock.key,
        owner: lock.owner,
        expiresAt: lock.expiresAt,
        active: new Date(lock.expiresAt).getTime() > now,
        remainingMs: Math.max(0, new Date(lock.expiresAt).getTime() - now),
      })),
  };
};

module.exports = { JOB_SCHEDULES, JOB_STATUSES, listJobs, getJob };
