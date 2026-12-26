# Production Readiness Checklist

Tracked launch gate for the Zim Tourism API. This document turns the
production-readiness review into small, reviewable work items.

- **Status key:** `[x]` done, `[~]` in progress / partially done, `[ ]` open.
- **P0** items block launch. **P1** items are the first product release.
  **P2/P3** items are follow-on hardening and platform work.
- Every item must ship with tests and a short evidence note. Update the status
  and link the PR in the same change that completes it.
- Keep PRs focused: one P0 theme per PR where possible.

Last reviewed: 2026-12-26 (checkbox reconciliation against the AUTH-1–4,
DATA-1–2, FIN-1–5, OPS-1–5 and VAL-1 implementation notes). Staging/operator
evidence and the open product items below remain; the formal `VAL-3` go/no-go
decision is still pending. Work-package implementation evidence is tracked in
[PRODUCTION_READINESS_REMEDIATION_PLAN.md](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Progress log

- **2026-12-26 — checklist reconciliation:** re-checked the written items
  against current code, tests and the work-package implementation notes.
  Marked done: multer 2.x, admin MFA + login lockout, shared rate-limit state
  (Mongo-backed), global API quota/429 documentation, proxy and Express
  timeouts, transactional cascades, the combined admin MFA/session item, and
  the Mongo-backed worker runtime. Recorded partial evidence for migrations,
  data protection, load/DR and SDK/contracts. Staging/operator evidence and the
  remaining P0–P3 items are still open.
- **2026-12-25 — VAL-1:** reviewed 34-check staging acceptance matrix across
  auth, data, Stripe, Paynow, messaging, and operations; guarded live staging
  probe for health/readiness/headers/public read/metrics/all 12 scheduler
  heartbeats/Alertmanager; manual GitHub staging-entrypoint workflow; evidence
  template/validator that rejects incomplete/non-staging claims; and a local
  synthetic rehearsal (7 passed, 2 skipped by environment, 12/12 heartbeats
  healthy). See [VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md) and
  [val1-local-probe-result.json](./val1-local-probe-result.json). The real
  staging matrix run with test-mode provider credentials and real proxy/network
  remains required; VAL-1 checkboxes stay partial.
- **2026-12-25 — OPS-5:** GitHub Actions pinned to reviewed full commit SHAs;
  live `Protect main` ruleset now requires `test`, `build-scan`, and both CodeQL
  language checks with no bypass actors; Dependabot covers Docker base images;
  Container Security runs daily and the Release workflow re-scans the candidate
  digest for newly disclosed critical CVEs before promotion; manual Deploy
  workflow validates a published immutable release, invokes the platform deploy
  hook, waits for `/health` and `/ready`, and records the previous-release
  rollback command. See [OPS_5_IMPLEMENTATION.md](./OPS_5_IMPLEMENTATION.md).
  The first real platform deploy/rollback remains an operator gate.
- **2026-12-25 — OPS-4:** backup policy with 5-minute RPO, 60-minute RTO,
  35-day retention, 7-day PITR window, and database/platform on-call owner;
  separate encrypted AES-256-GCM offsite archive runner with checksums,
  manifests, and `backup:mongodb` heartbeat/failure alerts; disposable
  `_restore_drill` guards; index rebuild + app `/ready` + representative
  read/write restore verification; and local synthetic rehearsal evidence
  (11,710 ms restore, 20 s archive/data-loss window, 59 collections, 341
  indexes). See [OPS_4_IMPLEMENTATION.md](./OPS_4_IMPLEMENTATION.md) and
  [ops4-restore-rehearsal-result.json](./ops4-restore-rehearsal-result.json).
  Production managed PITR enablement and the real-backup staging rehearsal
  remain operator gates.
- **2026-12-25 — OPS-3:** production telemetry template enablement and release/DSN
  placeholders, scrape-time database readiness plus separate liveness/readiness
  probe contract, operational payment/reconciliation/webhook/email gauges and
  on-call Alertmanager routing, explicit HTTP timeouts/body limits, bounded
  container log rotation, and async request-ID log context plus sensitive
  query/path redaction tests. See [OPS_3_IMPLEMENTATION.md](./OPS_3_IMPLEMENTATION.md).
  Real staging/metrics/trace/Sentry/on-call delivery and the live proxy/log
  retention configuration remain operator gates.
- **2026-12-25 — OPS-2:** single scheduled worker runtime with due-job selection
  from the shared schedule/heartbeat, renewable fenced Mongo leases with a
  Mongoose write guard, claimed/succeeded/failed/retrying/dead-lettered/stale
  accounting that never publishes clean success on item failures, stale recovery
  for bulk operations/announcements/exports/notifications, webhook in-progress
  non-2xx acknowledgement plus owner-fenced completion and a reclaim sweeper,
  worker backlog/dead-letter gauges and alerts, and worker-run recovery tests.
  See [OPS_2_IMPLEMENTATION.md](./OPS_2_IMPLEMENTATION.md). The platform
  scheduler/alert routing and real production secrets remain operator setup.
- **2026-12-25 — OPS-1:** production topology ADR 0001 (managed MongoDB replica
  set with auth/TLS/HA/PITR + digest-pinned containers), production Compose no
  longer includes bundled MongoDB and fails without an explicit `MONGODB_URL`,
  runtime secret-store file loading, reviewed production template, six-class
  credential rotation runbook/rehearsal, and a reviewed, check-gated release
  workflow that promotes the scanned digest with its SBOM. See
  [OPS_1_IMPLEMENTATION.md](./OPS_1_IMPLEMENTATION.md). Repository settings
  (GitHub `production` reviewers/branch protection and real secret-store
  accounts) and staging credential rotation still require operator setup.

- **2026-12-17 — P2 trust/admin hardening:** review reporting plus an admin
  moderation queue with review status (`published`/`flagged`/`hidden`), admin
  role-change and password-reset endpoints, admin profile edit/delete, session
  listing/revocation (self and admin) with access-token/session linkage and
  refresh-token reuse detection, audit events across auth/admin/moderation/
  payout-account actions, an admin dashboard summary plus audit-backed activity
  feed, and Stripe Connect Express onboarding for payout accounts. Result: 50
  suites / 443 tests pass. Admin MFA remains open.
- **2026-12-11 — P0.1 (PR [#1](https://github.com/phil23-4/api-tourism/pull/1),
  `feat/p0-production-hardening`):** production config validation
  (JWT/CORS/trust proxy), `CLIENT_URL` email links, review-target and
  rating-default integrity, and upload-limiter scoping. Result: 31 suites / 255
  tests pass, lint clean, 91.8% line coverage.
- **2026-12-12 — P0-01a (PR #2, `feat/p0-01a-runtime-upgrades`):** patch/minor
  runtime upgrades and removal of unused `jshint`. Production audit reduced from
  5 critical / 70 high to 3 critical / 43 high (unique); 31 suites / 255 tests
  still pass.
- **2026-12-12 — P0-01b (PR #3, `feat/p0-01b-major-upgrades`):** major upgrades
  (`jsonwebtoken` 9, `nodemailer` 10, `sharp` 0.35, `pm2` 7), Mongoose 9 /
  MongoDB driver 7 with middleware migration, `cross-env` moved to
  devDependencies, Compose MongoDB bumped to 7, and a blocking `audit:prod` CI
  gate added. Audit is now **0 critical / 0 high unallowlisted**; 3 PM2
  transitive highs are allowlisted until 2027-03-31.
- **2026-12-12 — P0-06 (PR #13, `feat/p0-06-reproducible-infra`):** immutable
  Compose runtime (no host source mount), MongoDB 7 single-node replica set,
  `zim_tourism` database name, removal of `vercel.json`/`.travis.yml`/dangling
  `bin`, multi-stage non-root production image with no devDependencies, Compose
  v2 test exit handling, and a Trivy + CycloneDX SBOM workflow. The image gate
  passes with **0 critical** findings; the high report currently shows 14 high
  findings, including the tracked `multer` 1.x follow-up.
- **2026-12-12 — P0-07 (PR #14, `feat/p0-07-observability`):**
  token-protected Prometheus metrics, OpenTelemetry tracing, optional Sentry,
  SLO/alert rules + Grafana dashboard, a k6 read/write load test, job heartbeat
  metrics, and a mongodump/mongorestore restore drill. Result: 38 suites / 284
  tests pass; the local restore drill passed against the seeded local database
  (11 collections, 171 documents); the staging load-test baseline and staging
  restore drill remain to be executed.
- **2026-12-12 — P0-08 (PR #15, `feat/p0-08-contract-hardening`):** stable
  `errorCode` values, `Idempotency-Key` replay for review creation, flat
  `POST /v1/reviews`, self-resolving profile routes, a static OpenAPI document at
  `/v1/openapi.json`, generated TypeScript schema types, and CI drift checks.
  The v2 envelope and cursor pagination remain open.
- **2026-12-12 — P1a (PR #16, `feat/p1-bookings`):** booking model, per-date
  departure capacity with atomic reservation and holds, status transitions,
  owner/admin booking APIs, cancellation/refund-policy snapshots, USD/ZiG
  minor-unit pricing, hold-expiry job, and booking OpenAPI/docs. Result: 41
  suites / 307 tests pass.
- **2026-12-12 — P1-02 (PR #17, `feat/p1-02-payments`):** Stripe
  PaymentIntents with automatic or manual capture, Paynow web checkout plus EcoCash/OneMoney/InnBucks
  express initiation and polling, raw-body Stripe signature and Paynow SHA-512 webhook
  verification, a unique `webhook_events` replay log, idempotent payment/refund/
  payout creation, partial and full refunds with cancellation-policy caps,
  Stripe Connect/manual/operator payouts, an immutable payment ledger with
  per-currency totals, and a lock-protected `reconcile-payments` job. Result: 44
  suites / 353 tests pass with 87.3% line coverage; provider adapters are mocked
  in tests and selected via `PAYMENTS_MOCK`, which production rejects.
- **2026-12-13 — P1-03a (`feat/p1-03-notifications`):** durable MongoDB email
  outbox, booking created/confirmed/cancelled/refunded templates, idempotent
  dedupe keys, atomic worker claims, exponential retries, dead-letter state,
  stale-lock recovery, job heartbeat, and tests. Result: 45 suites / 358 tests
  pass; reminder/review-request emails, preferences, SMS, and WhatsApp remain.
- **2026-12-13 — P1-03b (`feat/p1-03b-reminders`):** scheduler for departure
  reminders and post-completion review requests, booking sent markers, scheduler
  job heartbeat, config, cron docs, and tests. Result: 45 suites / 360 tests
  pass; preferences/opt-outs and SMS/WhatsApp remain.
- **2026-12-13 — P1-03c (`feat/p1-03c-preferences`):** per-user email
  preferences (`bookingUpdates`, `reminders`, `reviewRequests`), authenticated
  preference endpoints, signed unsubscribe links, worker-side opt-out enforcement,
  skipped outbox state, OpenAPI/SDK updates, docs, and tests. Result: 45 suites /
  363 tests pass; SMS/WhatsApp remain.
- **2026-12-13 — P1-03d (`feat/p1-03d-sms-whatsapp`):** opt-in SMS (Twilio) and
  WhatsApp (Meta Cloud API) channels, channel-aware outbox dedupe keys, profile
  phone lookup and E.164 normalization, per-channel preferences, deterministic
  test adapters, config/docs/OpenAPI updates, and tests. Result: 46 suites / 367
  tests pass; live Twilio/Meta provider sends and approved WhatsApp templates
  still need staging verification.
- **Next up:** P2 discovery/trust work, plus the remaining P0 launch-gate
  staging/security items.

## Baseline

Measured on `master` at `d64403e` before the first P0 PR:

| Check | Result |
| --- | --- |
| `yarn lint` | Pass |
| `yarn test` | 29 suites, 242 tests pass |
| Coverage | 92.0% lines, 71.1% branches, 89.7% functions |
| `yarn audit --groups dependencies` | 217 advisories (158 unique: 5 critical, 70 high) |
| Local Node | 24.13.1 vs `engines.node >=26`; commands need `--ignore-engines` locally |
| Deployment targets | CI/Docker use Node 26; Compose runs Node 26 + MongoDB 7 replica set; source is mounted only in the dev overlay |

The baseline is healthy for a content API. The gaps below are about production
safety and the missing booking/payment domain, not code structure.

## P0 — Launch blockers

### P0-01 — Upgrade vulnerable dependencies

Split into two PRs so the low-risk upgrade does not wait on major-version
migration.

- [x] **P0-01a — patch/minor runtime upgrades (PR #2):** Express 4.22,
      Mongoose 8.24, Joi 17.13, Cloudinary 2.11, compression 1.8, validator
      13.15, moment 2.31, multer 1.4.5-lts.2, express-rate-limit 5.5,
      swagger-jsdoc 6.3, swagger-ui-express 4.6; removed unused `jshint`; added
      `yarn audit:prod` and Dependabot.
- [x] **P0-01b — major upgrades + blocking gate (PR #3):** `jsonwebtoken` 9,
      `nodemailer` 10, `sharp` 0.35, `pm2` 7, Mongoose 9 / MongoDB driver 7;
      migrated model middleware to Mongoose 9's promise/sync style; moved
      `cross-env` to devDependencies; bumped Compose MongoDB to 7; added
      `scripts/audit-production.js` with a dated allowlist and made
      `yarn audit:prod` a blocking CI step.
- [x] Upgrade `moment` to ≥ 2.29.4 as an interim step (2.31 installed); a native
      date-library migration remains optional follow-up work.
- [ ] Replace deprecated `xss-clean` with a maintained sanitizer or rely on
      output encoding plus a strict CSP (deferred; not audit-flagged).
- [x] Upgrade `multer` from 1.4.5-lts.2 to 2.x (`package.json` now uses 2.5.0)
      to remove the DoS advisories the audit gate did not surface.
- [x] Make `yarn audit:prod` a blocking CI gate for production critical/high
      advisories.
- [x] Add Dependabot for weekly dependency PRs.

**Acceptance:** P0-01a passes lint and the full test suite without new audit
criticals. P0-01b makes `yarn audit:prod` blocking and reports zero
unallowlisted critical/high findings; every allowlist entry has an owner,
reason, and expiry date. The three PM2 transitive advisories are allowlisted
until 2027-03-31 and are not on the HTTP request path.

### P0-02 — Production configuration and secrets

- [x] Reject weak/default `JWT_SECRET` values in production and require at
      least 32 characters.
- [x] Add a CORS allowlist (`CORS_ORIGINS`) instead of `Access-Control-Allow-Origin: *`
      in production.
- [x] Add `TRUST_PROXY` so `req.ip`, rate limits, and logs work behind a
      reverse proxy.
- [x] Cover config validation with unit tests.
- [~] Move secrets to a managed secret store and document rotation. Runtime
      loader, reviewed production template, runbook and local configuration
      rehearsal are implemented in OPS-1; the real production secret-store
      account/reviewer environment and staging rotation must be configured by
      the operator.
- [~] Add `JWT_ISSUER`/`JWT_AUDIENCE` to the production template and verify
      them in staging. The optional values are now in the reviewed template;
      staging verification is still pending.
- [x] Add admin MFA and per-account login-lockout semantics. TOTP MFA and
      recovery codes are enforced for admins in production, and persistent
      account/IP backoff covers login, MFA, reset and resend attempts; see
      [AUTH_4_IMPLEMENTATION.md](./AUTH_4_IMPLEMENTATION.md).

**Acceptance:** a production process with a short/default `JWT_SECRET`, an
invalid `CORS_ORIGINS`, or a negative `TRUST_PROXY` fails fast with a clear
config error; a valid production config boots. `CORS_ORIGINS` defaults to
`CLIENT_URL` in production and remains open in development/test.

### P0-03 — Correct transactional email links

- [x] Build reset-password links from `CLIENT_URL`, not
      `http://link-to-app/reset-password`.
- [x] Build verification links from `CLIENT_URL`, not
      `http://link-to-app/verify-email`.
- [x] Cover both links with unit tests.
- [ ] Send a real reset/verification/restore email in staging and confirm the
      links land on the deployed frontend.

**Acceptance:** the outgoing email body contains
`${CLIENT_URL}/reset-password?token=…` and
`${CLIENT_URL}/verify-email?token=…`; no `link-to-app` string remains in the
repository.

### P0-04 — Edge, proxy, and rate-limit correctness

- [x] Remove the global `uploadLimiter` from `/v1` (it counted every failed
      request and could throttle unrelated traffic).
- [x] Apply upload limits only to routes that accept uploads.
- [x] Key upload limits by authenticated user, falling back to IP.
- [x] Return the API's JSON error envelope for `429` responses.
- [x] Keep all limiters disabled outside production.
- [x] Share rate-limit state across PM2 workers and containers. Implemented
      with the shared MongoDB `RateLimitCounter` store; Redis for distributed
      state remains P3 platform hardening.
- [x] Add a global per-IP/per-key API quota and document 429 client behaviour.
      `/v1` and authenticated routes have 600-request/15-minute quotas, and
      [API.md](./API.md) documents the `429 RATE_LIMITED`/`Retry-After`
      contract.
- [x] Add request timeouts and body-size limits at the proxy and in Express:
      `src/utils/httpServer.js`, `HTTP_BODY_LIMIT` and
      `deploy/reverse-proxy-limits.example.nginx.conf`.

**Acceptance:** upload routes are limited independently of read routes; a failed
`GET /v1/tours` never consumes an upload quota; multi-instance deployments use a
shared store before launch.

### P0-05 — Data integrity

- [x] Verify that a review target exists before creating a review; return
      `404 Tour not found` / `404 Attraction not found` instead of creating an
      orphan review.
- [x] Reject a review that targets both a tour and an attraction in the service.
- [x] Start new tours/attractions at `ratingsAverage: 0` instead of a fake
      `4.5`.
- [x] Reset `ratingsAverage` to `0` when the last review is removed.
- [x] Add integration tests for missing targets, new records, and last-review
      deletion.
- [ ] Add a scheduled rating-cache reconciliation job.
- [x] Use MongoDB transactions (replica set) for cascades and financial
      records. Restore/purge, booking, payment, payout, invoice and gift-card
      paths use `withTransaction`; see
      [DATA_1_IMPLEMENTATION.md](./DATA_1_IMPLEMENTATION.md) and
      [FIN_1_IMPLEMENTATION.md](./FIN_1_IMPLEMENTATION.md).

**Acceptance:** orphan reviews are impossible through the HTTP API; unrated
content reports `0` with `ratingsQuantity: 0`; deleting the last review leaves
the target at `0/0`, not `4.5/0`.

### P0-06 — Deployable, reproducible infrastructure

- [x] Remove the source bind mount from the production Compose path: the base
      Compose file runs the immutable image; only the dev overlay mounts source.
- [x] Pin MongoDB 7 as a single-node replica set (`rs0`) for local/CI, with the
      app connecting through `replicaSet=rs0`; production should use a managed
      replica set for high availability.
- [x] Replace the leftover `node-boilerplate` database name with `zim_tourism`
      (and `zim_tourism_test` in the test overlay).
- [x] Remove `vercel.json`, `.travis.yml`, and the dangling `package.json`
      `bin` entry.
- [x] Run the image as the non-root `node` user in every Compose variant and keep
      the `/health` healthcheck.
- [x] Add a Trivy image scan and CycloneDX SBOM workflow, plus Compose
      configuration validation for all overlays.
- [x] Record the single production topology in
      [ADR 0001](./adr/0001-production-topology.md): managed MongoDB replica set
      (authentication, TLS, HA, PITR) plus digest-pinned stateless containers.
- [x] Remove bundled MongoDB from the production Compose path and require an
      explicitly supplied managed `MONGODB_URL`; pin Node/MongoDB images by
      digest and remove `container_name` from scalable services.
- [x] Add a reviewer-gated `Release` workflow that verifies CI/CodeQL/container
      security for the commit, promotes the scanned digest to an immutable tag,
      and records its SBOM and manifest.

**Acceptance:** the production image runs with no host source mount, no bundled
MongoDB, and no repository `.env`; `docker compose config` rejects a missing
`MONGODB_URL`; `Container Security` scans the image and publishes its digest/SBOM;
the reviewed `Release` workflow promotes that digest and records the SBOM;
a clean host can boot, migrate, and pass `/ready`.

### P0-07 — Observability and performance

- [x] Add structured request metrics (latency, status, route) and a
      Prometheus-compatible `/metrics` endpoint protected by a bearer token.
- [x] Add tracing (OpenTelemetry) across HTTP and MongoDB; Cloudinary is covered
      by the HTTP instrumentation.
- [x] Add optional Sentry error tracking with release and request ID.
- [x] Define SLOs and Prometheus alerts for `/ready`, 5xx rate, p95 latency, and
      stale purge/reconcile heartbeats, plus a Grafana dashboard.
- [x] Add a k6 load test for read paths and a self-service write path, with a
      manual GitHub Actions workflow.
- [ ] Record the staging load-test baseline (p95, failure rate, request rate).
- [x] Add a `mongodump`/`mongorestore` restore drill script with collection-count
      verification.
- [x] Add explicit HTTP request/header/keep-alive timeouts, header/body/parameter
      limits, an edge-proxy limits example, and bounded container log rotation.
- [x] Re-measure MongoDB readiness on every metrics scrape and document separate
      liveness `/health` and readiness `/ready` probes.
- [x] Add operational gauges/alerts for payment unknown states, open
      reconciliation exceptions, failed webhooks, dead-lettered email, every
      worker heartbeat, backlog and dead letters, with an on-call Alertmanager
      example.
- [x] Add async request-ID log context and redaction tests for sensitive
      query/path values; correct the logging documentation overclaim.
- [ ] Verify metrics, traces, Sentry, readiness probes, and on-call alert
      delivery in staging with the real collector/DSN/destination.
- [x] Execute a local synthetic encrypted-backup restore rehearsal with index
      rebuild, app `/ready`, representative read/write, elapsed time, and
      data-loss-window evidence.
- [ ] Execute the restore rehearsal against a real production-like staging
      backup and record the result.

**Acceptance:** a staging failure produces an alert and a trace; the load test
meets the agreed p95 target at 2× expected launch traffic; a restore drill is
recorded. The instrumentation and harnesses are implemented; P0-07 remains open
until the staging baseline and restore-drill result are attached.

### P0-08 — API contract stability

- [ ] Normalise response envelopes in a `v2` (keep `v1` compatible).
- [x] Introduce stable string error codes alongside numeric HTTP status.
- [~] Publish a static OpenAPI document at `/v1/openapi.json` and generate
      TypeScript schema types in `sdk/`; a full generated client wrapper is still
      open.
- [x] Add `Idempotency-Key` support. Actor-scoped keys now cover review,
      booking, payment, refund, payout and export creation; see
      [DATA_2_IMPLEMENTATION.md](./DATA_2_IMPLEMENTATION.md).
- [x] Fix the unusable root profile routes and the flat `POST /v1/reviews` path.
- [ ] Add cursor pagination for large collections.

**Acceptance:** clients can rely on documented envelopes and error codes; the
OpenAPI document matches the integration tests; duplicate POSTs with the same
idempotency key have one effect. The additive v1 hardening is implemented; the
v2 envelope and cursor pagination remain open.

## Launch gate

All of these must be true before calling the API production-ready:

- [ ] Every P0 item above is checked, or explicitly waived with a dated,
      owner-approved note.
- [ ] Staging smoke test: login, refresh, verified-email flow, one read, one
      protected write, one upload, one soft delete + restore.
- [ ] Production backup taken and a restore drill completed.
- [~] Secrets rotated from every example/default value; `.env` is not in the
      image. `.dockerignore` excludes `.env` and `.env.*`, so the build context
      does not contain them; rotation of live values is still pending.
- [ ] `/ready` alerting and on-call ownership are live.
- [ ] Rollback path tested for the current image and the last migration.
- [ ] Load test at 2× expected launch traffic.
- [ ] Security review of auth, uploads, CORS, and proxy configuration.

## P1 — First product release: bookings and payments

### P1-01 — Booking domain

- [x] `Booking` model: user, tour, departure date, party size, price snapshot,
      currency, status, cancellation policy, timestamps.
- [x] Availability inventory per departure date with capacity, holds, and
      expiry; enforce `maxGroupSize`.
- [x] Status machine: `pending → confirmed → completed`, plus `cancelled` and
      `no-show`, with allowed transitions and audit events.
- [x] Owner/admin booking APIs: create, list, get, cancel, complete, no-show.
- [x] Concurrency-safe capacity decrement (atomic update or transaction).

### P1-02 — Payments

- [x] Stripe PaymentIntent/capture/refund for international cards.
- [x] Paynow/EcoCash/OneMoney/InnBucks integration for Zimbabwean rails.
- [x] Raw-body webhook verification, replay protection, and idempotent
      handlers.
- [x] `Idempotency-Key` on booking/payment creation.
- [x] Reconciliation job and an operator-visible payment ledger.
- [x] Payouts to guides/operators (Stripe Connect or local equivalent).
- [x] Refund and cancellation policy enforcement.
- [ ] Run a Stripe test-mode and Paynow sandbox end-to-end payment, webhook,
      refund, and Connect/manual payout in staging before enabling live keys.

### P1-03 — Notifications

- [x] Queued email/SMS/WhatsApp templates for booking confirmation, reminders,
      cancellation, refund, and review requests.
- [x] Outbox/worker retries with dead-letter handling and stale-lock recovery.
- [x] Notification preferences, opt-outs, and signed unsubscribe links.
- [ ] Verify live Twilio/Meta sends and approved WhatsApp templates in staging.

### P1-04 — Money and locale correctness

- [x] Store booking amounts in minor units with an ISO currency code.
- [x] Support USD and ZiG with an explicit no-implicit-FX policy (each tour is
      priced in one currency; conversion is a client/operator concern).
- [x] Add currency-aware tour filtering/sorting and booking display fields.

## P2 — Discovery, trust, and engagement

- [ ] Full-text/Atlas Search across destinations, attractions, and tours,
      with filters for dates, price, duration, rating, and category.
- [ ] Autocomplete and "similar tours" recommendations.
- [x] Reviews tied to completed bookings ("verified traveller"), reporting,
      and an admin moderation queue.
- [ ] Guide/operator verification: licence, languages, specialties,
      availability, and ratings.
- [ ] Favourites/wishlists, itineraries, and recently viewed.
- [x] Admin MFA, session listing/revocation, and refresh-token reuse detection.
      Sessions and reuse detection are in
      [AUTH_2_IMPLEMENTATION.md](./AUTH_2_IMPLEMENTATION.md); admin MFA and
      account-abuse backoff are in
      [AUTH_4_IMPLEMENTATION.md](./AUTH_4_IMPLEMENTATION.md).
- [x] Audit events for auth and admin actions, not only content lifecycle.

## P3 — Platform and scale

- [ ] API keys/OAuth client credentials, scopes, quotas, and per-key usage
      dashboards for partners.
- [ ] Signed outbound webhooks with retries and an event log.
- [ ] Redis for distributed rate limits, cache, and sessions. Limiter state is
      already shared via MongoDB; Redis remains optional platform hardening.
- [x] BullMQ (or equivalent) for purge/reconcile/email/webhook jobs. The
      Mongo-backed single worker runtime in
      [ADR 0002](./adr/0002-worker-runtime.md) provides leases, fencing,
      retries and job accounting; no Redis/BullMQ broker is used.
- [~] Migrations framework and a schema-change runbook. `yarn migrate:indexes`,
      `migrate:refunds` and `migrate:fin4` are one-off scripts with a deployment
      checklist in [OPERATIONS.md](./OPERATIONS.md); no migration framework
      exists yet.
- [~] Data export/DSAR, consent records, and retention policy aligned with
      Zimbabwe's Cyber and Data Protection Act. Soft-delete, audit, export and
      webhook retention windows are configurable, but there is no DSAR/consent
      implementation or legal-alignment review yet.
- [~] Load/soak testing, capacity plan, and disaster-recovery runbook. The k6
      load harness and the backup/DR runbook exist; soak results, a capacity
      plan and the pre-launch load evidence are still missing.
- [~] OpenAPI-generated SDK and contract tests for external consumers.
      Generated schema types and an OpenAPI artifact test exist; the generated
      client wrapper and an external-consumer contract suite remain open.

## Explicitly deferred

- Multi-tenant operator isolation.
- Loyalty/referral programmes.
- Native mobile push notifications.
- Real-time availability streaming.

Add an item here before building it, so the launch gate stays honest.
