# Monitoring and SLOs

The API exposes Prometheus metrics at `/metrics` when `METRICS_ENABLED=true`.
In production, `METRICS_TOKEN` is required and the endpoint rejects scrapes
without the bearer token. Health and readiness stay unauthenticated at
`/health` and `/ready`.

## SLOs

| Signal | Target | Notes |
| --- | --- | --- |
| Availability | 99.9% of requests are non-5xx, monthly | 43m 12s monthly error budget |
| Latency | p95 < 500 ms, p99 < 1 s | Measured over 5-minute windows |
| Readiness | `/ready` returns 200 within 2 minutes of a DB outage recovery | Database ping based |
| Purge freshness | `purge-deleted` succeeds every 25 hours | Daily cron with one-hour slack |
| Reconcile freshness | `reconcile-soft-deletes` succeeds every 75 minutes | 15-minute cadence with slack |
| Payment reconcile freshness | `reconcile-payments` succeeds every 45 minutes | 5–15-minute cadence with slack |
| Financial integrity freshness | `financial:integrity` succeeds every 14 hours | 6-hour cadence with slack |

## Metrics

`zim_tourism_http_requests_total{method,route,status_code}` and
`zim_tourism_http_request_duration_seconds{method,route,status_code}` use Express
route patterns such as `/v1/tours/:tourId`, never raw object IDs. Unmatched
requests use `route="unmatched"`.

Other series:

- `zim_tourism_database_ready` — set by `/ready`.
- `zim_tourism_job_last_success_timestamp_seconds{job}` — refreshed from the
  `jobheartbeats` collection written by the worker runtime.
- `zim_tourism_job_backlog_items{job}` — current retryable/unclaimed work for each
  job (pending outbox rows, stale payments, queued exports, due announcements,
  expired leases, purge candidates, and similar job-specific queues).
- `zim_tourism_job_dead_letter_items{job}` — current failed or manually
  retryable work (failed notifications, exports, announcements, bulk operations,
  deletion batches, webhook events, and open reconciliation exceptions).
- `zim_tourism_job_expected_interval_seconds{job}` — the schedule registry's
  expected interval, used to evaluate every worker heartbeat uniformly.
- `zim_tourism_process_*` and `zim_tourism_nodejs_*` — default process/runtime
  metrics.

## Prometheus

Use [prometheus.yml](./prometheus.yml) as the scrape config. The scraper reads
the bearer token from `/etc/prometheus/metrics-token`; create that file from the
same secret as `METRICS_TOKEN`.

Load [alerts.yml](./alerts.yml) as rule files. It covers API down, database not
ready, 5xx ratio, p95 latency, stale purge/reconcile/payment heartbeats, and
the generic worker rules `ZimTourismWorkerHeartbeatStale`,
`ZimTourismWorkerDeadLetters`, and `ZimTourismWorkerBacklogGrowing`.

## Grafana

[grafana-dashboard.json](./grafana-dashboard.json) provides request rate, 5xx
ratio, p95 latency, database readiness, and job freshness panels. Import it and
select the Prometheus datasource.

## Runbook links

- Readiness and database failures: [../docs/OPERATIONS.md](../docs/OPERATIONS.md#monitoring-and-health)
- Job failures and stale locks: [../docs/OPERATIONS.md](../docs/OPERATIONS.md#troubleshooting-runbook)
- Deployment and rollback: [../docs/OPERATIONS.md](../docs/OPERATIONS.md#deployment-checklist)
