# OPS-3 implementation notes

Date: 2026-12-25

This change implements `OPS-3` (runtime observability and alerting) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Production telemetry enablement

The reviewed [production environment template](../deploy/production.env.example)
now enables telemetry explicitly:

- `METRICS_ENABLED=true` with a non-placeholder `METRICS_TOKEN`;
- `OTEL_ENABLED=true` with `OTEL_EXPORTER_OTLP_ENDPOINT` pointing at the
  deployment's collector;
- a Sentry DSN and `SENTRY_ENVIRONMENT=production`;
- `RELEASE=CHANGE_ME_RELEASE` as an explicit release identifier to replace from
  the deployment/release platform.

Production config rejects placeholder metrics tokens, missing OTLP endpoints
when tracing is enabled, placeholder Sentry DSNs, and placeholder release
identifiers. The app still starts with observability disabled for local/test
unless the fields are set. A staging deployment must replace the template
values from the managed secret store and confirm delivery; that external check
is recorded as an operator gate, not simulated by this change.

Tracing already starts before Express/Mongoose load and exports HTTP and Mongo
spans to OTLP and, when a DSN is set, Sentry. Sentry captures 5xx errors with
request ID, method, redacted path, status, user ID, and release. The release
identifier flows into the OTel resource and Sentry scope.

## Readiness on scrape and separate probes

- `GET /health` remains a pure liveness probe: the process is up, no DB check.
- `GET /ready` remains the traffic-admission probe: it pings MongoDB and returns
  200 or 503.
- Every `/metrics` scrape now calls the same database health check and sets
  `zim_tourism_database_ready` before serving metrics. The readiness alert no
  longer depends on a user hitting `/ready`.
- [deploy/platform-probes.example.json](../deploy/platform-probes.example.json)
  records the contract: liveness `/health`, readiness `/ready`, startup grace,
  and the rule that traffic admission must use readiness, never liveness.
- `monitoring/README.md` and `docs/OPERATIONS.md` describe the platform probe
  configuration and readiness alert threshold.

## Alerts and on-call routing

New gauges are refreshed on every scrape:

- `zim_tourism_payment_unknown_states{kind="payment"|"refund"}` — payment/refund
  records in `requires_reconciliation`;
- `zim_tourism_reconciliation_exceptions{status="open"|"resolved"}` — provider
  reconciliation exception counts;
- `zim_tourism_webhook_failed_events{provider}` — failed webhook events;
- `zim_tourism_notification_outbox_failed_items{channel}` — dead-lettered
  notification outbox items, including email.

New rules in [monitoring/alerts.yml](../monitoring/alerts.yml):

- `ZimTourismPaymentUnknownState`
- `ZimTourismReconciliationExceptionsOpen`
- `ZimTourismWebhookFailures`
- `ZimTourismOutboundEmailFailures`

OPS-2's `ZimTourismWorkerHeartbeatStale` covers every registered job heartbeat,
while `ZimTourismWorkerDeadLetters` and `ZimTourismWorkerBacklogGrowing` cover
dead-letter and backlog growth. Existing API/5xx/latency/job-specific alerts
remain.

[prometheus.yml](../monitoring/prometheus.yml) now points at
`alertmanager:9093`. [alertmanager.example.yml](../monitoring/alertmanager.example.yml)
routes critical and worker/payment/reconciliation/webhook/email alerts to an
on-call webhook receiver with grouping, severity routing, repeat intervals, and
resolved notifications. The example URL is a placeholder; the deployment must
replace it with the on-call provider/relay supplied from the managed secret
store. Real on-call routing and alert delivery require operator configuration.

## HTTP timeouts, body limits, and container logs

New environment settings and defaults:

| Setting | Default |
| --- | --- |
| `HTTP_REQUEST_TIMEOUT_MS` | `30000` |
| `HTTP_HEADERS_TIMEOUT_MS` | `15000` |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS` | `5000` |
| `HTTP_MAX_HEADERS_COUNT` | `200` |
| `HTTP_BODY_LIMIT` | `1mb` |
| `HTTP_PARAMETER_LIMIT` | `1000` |

`src/utils/httpServer.js` creates the HTTP server with explicit `requestTimeout`,
`headersTimeout`, `keepAliveTimeout`, and `maxHeadersCount`; config rejects a
headers timeout above the request timeout. Express JSON and urlencoded parsers
and the webhook raw-body parser use `HTTP_BODY_LIMIT`; urlencoded uses
`HTTP_PARAMETER_LIMIT`. The default body limit test sends >1 MB JSON and gets
413. The fix also corrects the existing upload-dimension error to use the
`REQUEST_ENTITY_TOO_LARGE` constant.

`deploy/reverse-proxy-limits.example.nginx.conf` documents matching edge
`client_max_body_size`, header/body/send/read timeouts, header buffers, and
request buffering. The base Compose app container sets the json-file driver to
`max-size: 10m` and `max-file: 5`; managed deployments must configure equivalent
bounded log retention (documented in OPERATIONS/monitoring).

## Request-correlated logs and redaction

A new async request context (`src/utils/requestContext.js`) is entered by the
request ID middleware. A Winston format adds `requestId` to structured log
records emitted while handling that request, including async continuations and
logs that do not explicitly pass `requestId`. Worker/background logs outside a
request do not claim a request ID. HTTP access logs still include it and the
`X-Request-Id` response header remains.

`redactUrl` now also covers API-key, secret/password/passcode, signature/sig,
id-token, code-verifier/challenge, session/sessionId, and related query values,
in addition to the existing token/refreshToken/resetToken/verifyToken patterns
and `/v1/public/invoices/<capability-token>` path segments. The IP-denied audit
metadata and idempotency `path` metadata use the redacted URL. The previous
"every log line includes a request ID" wording is corrected: request-correlated
application logs and HTTP logs do; background logs do not.

## Verification

Run on 2026-12-25 with Node.js 26 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 115 suites / 789 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier on changed JS and `git diff --check` | Passed |
| Config validation tests | HTTP/body limits, placeholder metrics/Sentry/release, and OTLP requirements pass |
| Scrape readiness test | Setting DB gauge false, then `/metrics` returns `zim_tourism_database_ready 1` |
| Body-limit test | >1 MB JSON returns 413 |
| Workflow/YAML manifests | monitoring/prometheus/Alertmanager parsed; `node scripts/run-worker.js --list` still lists all jobs |

New regression coverage: `tests/integration/ops3Observability.test.js`,
`tests/unit/config/requestContextLogging.test.js`,
`tests/unit/config/httpServer.test.js`, plus extended config, morgan, monitoring,
and production-template tests.

## Staging verification checklist (operator gate)

1. Deploy a staging task with the reviewed observability env values and the real
   collector endpoint, Sentry DSN, metrics token, and release identifier.
2. Scrape `/metrics` with the bearer token: confirm 200, request counters,
   `zim_tourism_database_ready 1`, and the new operational gauges.
3. Generate a representative request and confirm a trace appears in the OTLP
   collector and Sentry; trigger a controlled 5xx and confirm the Sentry event
   carries `requestId`, method, redacted path, and release.
4. Configure the `production` on-call receiver from the Alertmanager example and
   send a test alert/resolve; verify the alert reaches the on-call destination.
5. Confirm the platform liveness probe uses `/health`, the readiness/load-balancer
   probe uses `/ready`, and the platform log retention and proxy timeouts/body
   limits match the examples and env values.
6. Record the staging results/date/owner before launch. This change provides the
   code, manifests, defaults, and local tests; it does not have access to the
   real collector, Sentry project, or on-call destination.
