# OPS-2 implementation notes

Date: 2026-12-25

This change implements `OPS-2` (scheduled workers, leases, and job accounting)
from the [production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).
The runtime decision is [ADR 0002](./adr/0002-worker-runtime.md).

## One scheduler and worker runtime

- `scripts/run-worker.js` is the single scheduled entry point. The platform
  scheduler runs it once per minute with the released image, runtime secrets,
  and `NODE_ENV=production`.
- It selects due jobs from `JOB_SCHEDULES` and each job's
  `JobHeartbeat.lastRunAt`, then runs them sequentially and exits. A restart
  loses no schedule because due-ness is in MongoDB, not process memory.
- `--job=<name>` runs one job; `--all` forces every job; `--list` prints names.
  `yarn worker:run`, `yarn worker:list`, and the `node` command are documented.
- The runtime registers all required work: hold expiry, booking-notification
  scheduling, notification outbox, payment/gift-card reconciliation, admin
  operations/approvals, exports, announcements, deletion reconciliation, purge,
  financial integrity, and stale-webhook recovery (11 jobs total).
- Existing per-job scripts are compatibility wrappers over the same runtime. No
  separate worker process, image, or cron schedule is supported.

## Renewable leases and write fencing

`JobLock` is now a lease record with `owner`, `fencingToken`, `heartbeatAt`,
`expiresAt`, and the existing unique key. The shared `withLock` runtime:

- atomically acquires only an expired/absent lease (a live lease is not stolen),
  incrementing the fencing token;
- renews before expiry and records heartbeats; renewal is conditional on the
  same owner, token, and an unexpired lease;
- marks the lease lost if renewal fails or if its expiry passes;
- releases only the matching owner/token. A lost holder cannot delete or renew a
  new holder's lease;
- runs the job callback inside an async-local lease context.

A global Mongoose plugin guards every write made from a leased worker context
(`save`, `insertMany`, `bulkWrite`, updates, replaces, and deletes). Once a
lease is expired/lost, any such write throws `JOB_LEASE_LOST` before reaching
MongoDB. Item loops in hold expiry, notification scheduling/sending, payment
and gift-card reconciliation, approvals, bulk operations, exports, announcements,
and data maintenance also assert the lease at key boundaries. GridFS cleanup in
exports asserts before deletion and the export stream checks its own per-job
lease before each row. A normally completed run marks its lease context released
before deleting the row, so fire-and-forget writes cannot outlive the run.

## Per-run accounting

`JobHeartbeat` now records:

- `itemsClaimed`
- `itemsSucceeded`
- `itemsFailed`
- `itemsRetrying`
- `itemsDeadLettered`
- `staleWorkCount`

`recordJobRun` writes these from each job's normalized counts and records a
failed heartbeat (`lastRunStatus: failed`, no new `lastSuccessAt`) whenever
`failed > 0` or `deadLettered > 0`. A partial item failure therefore cannot
publish a clean success. `GET /v1/admin/jobs` exposes the new fields plus lease
`fencingToken` and `heartbeatAt`. The command exits non-zero when a run has item
failures/dead letters.

Examples:

- Notification send maps outbox processed/sent+skipped/failed/retry/exhausted
  and recovered stale locks to claimed/succeeded/failed/retrying/dead-lettered/
  stale.
- Hold expiry maps candidate, transaction success/failure and stale candidate
  counts.
- Bulk operations count failed and partially-failed operations as failed/dead
  lettered and reclaimed operations/items as stale.
- Financial integrity counts checks run, checks passed/failed and unresolved
  issues. It remains read-only.

## Stale-claim recovery

- **Hold expiry:** existing conditional transaction claim prevents two workers
  from expiring the same booking; the lease guard stops late cleanup.
- **Notification outbox:** stale `processing` rows older than
  `NOTIFICATION_LOCK_TIMEOUT_MINUTES` return to `pending`; the per-row `lockId`
  prevents the previous worker's final update after recovery.
- **Exports:** the DATA-2 per-job `leaseOwner`/`leaseExpiresAt` lease remains and
  is now renewed inside the worker; expired leases are reclaimed and previous
  GridFS files removed. Lost lease holders cannot complete or overwrite.
- **Bulk operations:** a `running` operation left by a crashed job-lease holder
  is claimed by the next run (`attempts` increments), its stale `running` items
  are returned to `pending`, and it completes; `leaseOwner`/`leaseExpiresAt`
  and claim ownership fields are recorded. `processQueued` reports reclaimed
  operations/items.
- **Announcements:** a `sending` announcement is reclaimed on the next run,
  with `attempts`, `leaseOwner`, and `leaseExpiresAt`; only the current claim
  owner can finalize or fail it.
- **Deletion reconciliation/purge:** retry candidates and purge claims retain
  their existing conditional predicates and now run under the fenced job lease.
- **Webhook processing:** see below; a dedicated `webhooks:reclaim` job marks
  expired processing leases retryable.

## Webhook acknowledgement and reclaim

Webhook processing now has an explicit owner and processing lease:

- A new event gets a random `processingOwner` and a 5-minute
  `processingExpiresAt`.
- A duplicate that finds an active `processing` event returns HTTP **409**
  `PAYMENT_WEBHOOK_IN_PROGRESS` instead of a 2xx "received" acknowledgement. The
  provider retries later.
- A duplicate after `processed`/`ignored` is durably complete and returns the
  existing 200 replay response.
- Claiming a `failed` or expired `processing` event is an atomic
  `findOneAndUpdate`; two retries cannot both own it. Completion/failure updates
  require the same owner and clear the processing lease. A lost owner gets
  `WEBHOOK_PROCESSING_LEASE_LOST`.
- `webhookService.reclaimStaleWebhookEvents` marks only expired processing
  leases as `failed` with an explicit error; legacy processing rows without a
  lease expire after the old five-minute age window. The next provider retry
  atomically reclaims and processes them. The `webhooks:reclaim` worker job runs
  every minute.

## Backlog and dead-letter observability

`src/services/workerBacklog.service.js` computes per-job retryable/unclaimed
work and failed/dead-letter work from the real collections. `/metrics` now
exposes:

- `zim_tourism_job_backlog_items{job}`
- `zim_tourism_job_dead_letter_items{job}`
- `zim_tourism_job_expected_interval_seconds{job}`

Existing `zim_tourism_job_last_success_timestamp_seconds{job}` remains.
`monitoring/alerts.yml` adds `ZimTourismWorkerHeartbeatStale` (for every job),
`ZimTourismWorkerDeadLetters`, and `ZimTourismWorkerBacklogGrowing`; the
existing purge/payment/financial alerts remain. `monitoring/README.md` documents
the series and rules.

## Verification

Run on 2026-12-25 with Node.js 26 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 112 suites / 774 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| `node scripts/run-worker.js --list` | Lists all 11 registered jobs |
| `node scripts/run-worker.js --job=webhooks:reclaim` | Completed and recorded counts |
| `node scripts/run-worker.js --all` (test DB) | Completed all 11 jobs, exit 0 |
| Prettier and `git diff --check` | Passed |

New regression coverage is in
`tests/integration/ops2WorkerRuntime.test.js` (live renewal, expired lease
reclaim, old owner cannot write, killed-holder lease recovery, stale bulk
operation/item recovery, partial failure counts and non-clean status) and
`tests/integration/ops2WebhookProcessing.test.js` (active duplicate is non-2xx,
processed duplicate replay, expired-only sweep, owner-fenced completion).
`tests/unit/utils/jobHeartbeat.test.js` covers the new counts and gauges;
`tests/unit/config/monitoring.test.js` asserts the worker alerts.

## Operator setup

1. Either leave the default in-process scheduler enabled
   (`WORKER_INPROCESS_ENABLED=true`) or schedule **one** platform task every
   minute from the released image digest:
   `NODE_ENV=production node scripts/run-worker.js`. The in-process scheduler
   invokes the same leased runtime. If you use a platform task, use the same
   runtime secret store/injection and managed `MONGODB_URL` as the API; do not
   run the old scripts as separate scheduled workers.
2. Configure `WORKER_LEASE_SECONDS` (default 60) consistently for all worker
   runs. It bounds stale recovery and is renewed while a job is active.
3. Configure Prometheus alerts for the new worker rules and route them to the
   on-call destination (OPS-3 routing remains pending).
4. Inspect `GET /v1/admin/jobs` and the `zim_tourism_job_*` metrics during the
   first scheduled runs; confirm every heartbeat reaches a successful state.

The real platform scheduler, alert routing, and production credential/secret
infrastructure are deployment configuration and remain operator-owned.
