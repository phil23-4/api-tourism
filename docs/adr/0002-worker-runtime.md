# ADR 0002: one scheduled worker runtime with leased runs

- Status: Accepted
- Date: 2026-12-25
- Work package: OPS-2
- Depends on: [ADR 0001](./0001-production-topology.md)

## Context

The repository had one standalone script per job. They used static 15-minute
`JobLock` rows without renewal or fencing, recorded incomplete result counts,
and some jobs (bulk operations and announcements) had no stale-claim recovery.
A killed worker could therefore leave work stuck or let a paused worker continue
writing after another worker had claimed the job.

## Decision

There is one worker runtime: a platform scheduler invokes the released API image
with `node scripts/run-worker.js` **once every minute**. That process connects to
MongoDB, computes which jobs are due from their last run and the schedule in
`JOB_SCHEDULES`, runs them sequentially, and exits. A single job can be invoked
with `--job=<name>`; `--all` forces every registered job.

*Amendment (2026-12-25):* the released API process also starts this same runtime
in-process by default (`WORKER_INPROCESS_ENABLED=true`), immediately after it
starts listening and then once per minute. A web-service-only deployment then
still generates export files and drains the notification outbox. The cron
command remains supported and uses the same leases, so an external scheduler,
multiple API instances, or a mixed rollout cannot run a job concurrently.

The same image digest and runtime secret injection as the API are used. The
legacy per-job scripts remain compatibility wrappers over the same runtime and
must not be deployed as separate schedulers. The in-process scheduler is
deliberately stateless: a restart loses no schedule because due-ness comes from
MongoDB heartbeats, and no in-memory timer is a source of truth.

Every registered run (hold expiry, booking-notification scheduling, notification
outbox, payment reconciliation, admin operations, exports, announcements,
deletion reconciliation, purge, financial integrity, and stale-webhook recovery)
uses the same lease mechanism:

1. Acquire an atomic lease on job name in `job_locks`. The lease carries an
   owner UUID, increasing fencing token, expiry, and heartbeat timestamp.
2. A timer renews the lease before expiry while the job is active. Lease loss
   (expiry, rejected renewal, or another owner) marks it lost.
3. The callback runs in an async-local lease context. A Mongoose write guard
   makes every save/update/delete inside that context fail with
   `JOB_LEASE_LOST` once the lease is lost, regardless of which service issued
   it. Key item loops also explicitly assert the lease at boundaries.
4. Expired leases can be reclaimed by a fresh run; the old owner's token and
   owner cannot renew, release, or write.
5. Each run records claimed / succeeded / failed / retrying / dead-lettered /
   stale counts on `JobHeartbeat`; any failed or dead-lettered count records a
   failed run rather than a clean success.

Per-item stale recovery uses existing atomic predicates where present and adds
claim ownership to bulk operations and announcements. A new worker can reclaim
`running` bulk operations, `sending` announcements, stale notification rows,
expired export leases, expired webhook processing leases, and stuck deletion
batches after the prior holder's lease is lost.

## Consequences

- Scheduling cadence is defined once by `JOB_SCHEDULES`; the platform only needs
  one cron/one scheduler task (`* * * * *`), not ten separate schedules.
- A worker that loses its lease cannot write through Mongoose even if it is
  paused mid-run. Long provider/GridFS operations check the lease before their
  next item/claim.
- `JobLock` is now a lease table; `job_locks` rows carry `fencingToken` and
  `heartbeatAt`. Old locks from a crashed worker expire and are reclaimable.
- `/v1/admin/jobs` exposes the additional counts and lease metadata; Prometheus
  exposes backlog, dead-letter, and expected-interval gauges and generic worker
  alert rules.
- OPS-3 owns on-call routing for these alerts; OPS-4/5 own backup and supply
  chain controls.
