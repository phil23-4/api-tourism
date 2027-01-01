# Production Readiness Checklist

Tracked launch gate for the Zim Tourism API. This document turns the
production-readiness review into small, reviewable work items.

- **Status key:** `[x]` done, `[~]` in progress / partially done, `[ ]` open.
- **P0** items block launch. **P1** items are the first product release.
  **P2/P3** items are follow-on hardening and platform work.
- Every item must ship with tests and a short evidence note. Update the status
  and link the PR in the same change that completes it.
- Keep PRs focused: one P0 theme per PR where possible.

Last reviewed: 2027-01-01 (P0-08 API contract, P2 discovery, P3 platform,
Bundle D docs/ops, and the Bundle E privacy implementation on top of the
2026-12-30 AWS staging deployment and backup-persistence update). P0-08, the P2
discovery items (except Atlas Search, which needs a hosted Atlas index), and
the P3 platform items (partner API clients/OAuth/scopes/quotas/usage, signed
outbound webhooks, optional Redis adapters) are implemented. Bundle D completed
the repository security review, the tracked migrations framework and
schema-change runbook, and the single-source production
template/configuration documentation. Bundle E added the consent ledger,
self-service DSAR access exports, an admin-reviewed erasure workflow with
immediate anonymization/purge and documented retention exceptions, and
[PRIVACY.md](./PRIVACY.md) with the CDPA mapping and operator checklist. The
staging ECS stack is deployed behind HTTPS, the encrypted MongoDB backup now
uploads to S3, and the last recorded live staging probe passed all 9 checks,
including Alertmanager visibility. The full 34-check VAL-1 evidence record,
VAL-2 load/rollback/restore evidence, the open product/legal items below and
the formal `VAL-3` go/no-go decision remain pending. Work-package
implementation evidence is tracked in
[PRODUCTION_READINESS_REMEDIATION_PLAN.md](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

Merged PRs covering the recent bundles: [#100](https://github.com/phil23-4/api-tourism/pull/100)
(P0-08 API contract), [#101](https://github.com/phil23-4/api-tourism/pull/101)
(audit dependency fix), [#102](https://github.com/phil23-4/api-tourism/pull/102)
(safe dependency updates), [#103](https://github.com/phil23-4/api-tourism/pull/103)
(vulnerability remediation), [#104](https://github.com/phil23-4/api-tourism/pull/104)
(P2 discovery), [#105](https://github.com/phil23-4/api-tourism/pull/105)
(P3 platform), and [#106](https://github.com/phil23-4/api-tourism/pull/106)
(Bundle D docs/ops).

## Progress log

- **2027-01-01 — Bundle E privacy implemented ([PR #107](https://github.com/phil23-4/api-tourism/pull/107)):** added granular marketing
  consent records (`ConsentRecord` per user/purpose with policy version,
  source, grant/withdraw timestamps, append-only history, and audit events)
  exposed at `GET/PUT /v1/privacy/consents`, mirrored into the marketing
  notification preference and synchronized from preference changes and signed
  unsubscribe links; added an idempotent legacy-opt-in backfill migration.
  Added self-service DSAR access exports (`POST /v1/privacy/access-requests`)
  with allow-listed personal data, no credentials/tokens/MFA secrets/other
  users' records, `Cache-Control: private, no-store`, and request/audit
  records. Added the reauthenticated erasure workflow
  (`POST /v1/privacy/erasure-requests`, own list/get/cancel) and operator
  queue (`/v1/admin/privacy/requests` + decision with
  `privacy.read`/`privacy.manage`), with immediate purge/anonymization, review
  attribution anonymization, personal-data cleanup, financial-record
  retention, outcome/audit evidence, and
  `PRIVACY_REQUEST_DUE_DAYS`/`PRIVACY_REQUEST_RETENTION_DAYS` with a TTL.
  Documented the processing inventory, consent model, DSAR procedure,
  retention schedule, processors/cross-border list, breach response, and CDPA
  compliance mapping/open legal items in [PRIVACY.md](./PRIVACY.md); updated
  API/OpenAPI/SDK/config/architecture/operations/README docs and the backup
  policy. Evidence: 7 privacy integration tests, config-doc/template and
  backup-policy tests, OpenAPI/SDK artifact tests, `yarn lint` with 0 errors,
  and the full Jest suite (144 suites, 944 tests on a replica set). The
  legal/DPO review remains open as its own P3 item.
- **2027-01-01 — Bundle D docs/ops ([PR #106](https://github.com/phil23-4/api-tourism/pull/106)):** added the evidence-backed security review
  of authentication, uploads, CORS, proxy/HTTP-edge configuration, and the
  production secrets baseline in
  [SECURITY_REVIEW.md](./SECURITY_REVIEW.md); fixed low-severity Finding F-1 by
  skipping Mongo operator sanitization of raw webhook bodies (regression test
  `requestSanitize`). Added the tracked migrations framework: a
  `SchemaMigration` model, checksum/lock-protected
  `scripts/migrate.js` (`status`, `up`, `down`, `--dry-run`, `--to`), and an
  idempotent `migrations/` baseline, with seven migration tests and the
  expand/contract runbook in [OPERATIONS.md](./OPERATIONS.md#schema-migrations).
  Removed the stale `.env.production.example`; `.env.example` and
  `deploy/production.env.example` are now the single documented local and
  production templates, production's no-repository-`.env` behavior is
  documented, `SECRETS_DIR` is in the configuration table, and
  `docsConfiguration` tests assert every config-schema key and template
  variable is documented and the production template uses only schema keys.
  Reconciled this guide and the `VAL-3` checklist. Review/verification evidence:
  16 targeted security suites (120 tests), 7 migration tests, 4
  docs/config drift tests, `yarn lint` with zero errors, and the full Jest
  suite (143 suites, 937 tests on a replica set) all passed.
- **2027-01-01 — P3 platform implemented:** added admin-managed partner API
  clients with OAuth 2.0 client-credentials tokens, `catalog:read` /
  `guides:read` / `usage:read` scopes, per-minute and per-day quotas, API-key
  and bearer authentication, `/v1/partner/*` catalog endpoints, per-key daily
  usage counters and admin usage dashboards. Added signed outbound webhooks
  (`outbound-webhook` services/models) with HMAC-SHA256 signatures, exponential
  retries, dead-letter manual retry, deletion/rotation, admin event-log
  endpoints, a new `outbound-webhooks:deliver` worker job (14 scheduled
  heartbeats total), and emissions from booking, payment, refund and guide
  verification flows. Added optional Redis support (`REDIS_URL`): Redis-backed
  rate-limit store and API-client quotas with MongoDB fallback, Redis JSON
  cache for autocomplete/similar tours, and a short-TTL session-listing cache
  (MongoDB remains the session source of truth). Integration coverage:
  `apiClients`, `outboundWebhooks`, `redisPlatform`; backup policy updated for
  the four new collections.
- **2027-01-01 — P2 discovery implemented:** added prefix autocomplete across
  tours, attractions and destinations and ranked similar-tour recommendations;
  user-scoped favourites, wishlists, itineraries (day/order items and date
  ranges) and recently-viewed history with hydration, idempotent writes and
  private cache headers; and guide/operator profiles with licence, languages,
  specialties, availability, derived tour ratings, submission and admin
  verify/reject/suspend workflows. Verification actions write audit events.
  Integration coverage: `discoverySearch`, `personalDiscovery`,
  `guideVerification`. Atlas Search remains open.
- **2027-01-01 — P0-08 API contract completed:** added a `/v2` mount that
  normalizes every JSON success body to `{ status: 'success', data, meta? }`
  and every error to `{ status: 'fail' | 'error', error: { code, message,
  details? } }` while `/v1` keeps its historical shapes, auth and shared rate
  limits. Added opt-in cursor pagination (`pagination=cursor` + `cursor`) with
  an `_id` tie-breaker, `INVALID_CURSOR` validation, and cursor mode on tours,
  attractions, destinations, reviews (including `/users/me/reviews`), users and
  audit events; offset pagination is unchanged. Extended `yarn sdk:generate` to
  emit a dependency-free typed fetch client (`sdk/client.ts`, `sdk/index.ts`)
  and fixed non-object schema emission (`Coordinates` is now a type alias);
  `yarn sdk:typecheck` runs locally and the CI infra job type-checks the
  generated SDK. Evidence: unit tests for the envelope and cursor helpers,
  integration tests for `/v2` envelopes and cursor walks, and generator drift
  tests.
- **2026-12-30 — readiness quick wins (PR
  [#99](https://github.com/phil23-4/api-tourism/pull/99)):** added the CI
  `infra` job (`npm ci`, `tsc --noEmit`, `cdk synth` with no AWS credentials
  and a committed `infra/cdk.context.json`); removed deprecated `xss-clean` in
  favour of schema validation, client output encoding and Helmet's CSP; added
  the 6-hourly `reconcile-ratings` worker job (13 scheduled heartbeats total)
  with unit tests, backlog/metrics and VAL-1 probe coverage; and activated
  `JWT_ISSUER`/`JWT_AUDIENCE` in the production environment templates and the CDK
  task environment with token-service unit tests. Staging verification of the
  JWT claims and the new job heartbeat remains pending until the staging stack
  is redeployed.
- **2026-12-30 — AWS staging deployed and validation probe green:** the ECS
  Fargate stack is live in `eu-north-1` behind the custom HTTPS domain
  `staging-api.phillipchapita.com` (ACM certificate attached; port 80 → 443
  redirect), with Atlas `zim_tourism_staging`, two healthy API tasks and the
  worker/backup EventBridge Scheduler schedules enabled. The GitHub OIDC
  deploy role (`zim-tourism-staging-github-deploy`) was created and
  live-tested; release `v1.0.0-rc.3` was published and deployed through
  `deploy-staging-ecs.yml`. Encrypted backups now upload to S3
  (`BACKUP_OUTPUT_DIR=s3://…/mongodb`); the one-off backup task exited 0 and
  wrote an archive + manifest, and all 12 job heartbeats are healthy.
  `staging-validation.yml` run `52570391639` initially passed 8 checks with
  the optional Alertmanager check skipped; after adding a
  bearer-token-gated Alertmanager service to the staging stack and setting
  `STAGING_ALERTMANAGER_URL`/`STAGING_ALERTMANAGER_TOKEN`, run `52708406898`
  passed all 9 live checks. The 34-check VAL-1 evidence record, VAL-2
  soak/rollback/restore evidence and the `VAL-3` decision remain open.
  Merged follow-ups: PRs
  [#93](https://github.com/phil23-4/api-tourism/pull/93) (backup S3 upload +
  staging stack fixes), [#94](https://github.com/phil23-4/api-tourism/pull/94)
  (release workflow `security-events` permission),
  [#95](https://github.com/phil23-4/api-tourism/pull/95) (release promote
  checkout) and [#96](https://github.com/phil23-4/api-tourism/pull/96) (OIDC
  deploy role permission, runtime MongoDB tools, restore-drill drop via the
  Node driver) and [#98](https://github.com/phil23-4/api-tourism/pull/98)
  (bearer-token-gated Alertmanager service).
- **2026-12-29 — change review (launch verdict unchanged):** reviewed
  `7fa0248..82989d5` plus the current working-tree changes. Mailtrap Email API
  sending is now an optional transport (PR
  [#89](https://github.com/phil23-4/api-tourism/pull/89)); AWS ECS/EC2 staging
  deployment paths and their digest-pinned deploy workflows were added (PR
  [#87](https://github.com/phil23-4/api-tourism/pull/87)), followed by the CDK
  stack (PR [#88](https://github.com/phil23-4/api-tourism/pull/88)); and Joi
  18.3.2 plus the OpenTelemetry/Sentry dependency updates landed (PRs
  [#78](https://github.com/phil23-4/api-tourism/pull/78) and
  [#85](https://github.com/phil23-4/api-tourism/pull/85)). The focused suites
  pass (4 suites, 31 tests), the `infra` project builds, and no live AWS
  deployment had been performed at the time of that review (superseded by the
  2026-12-30 entry). The review found open AWS-staging backup, secret
  catalog, CI and scheduler-IAM issues; see
  [Staging automation review](#staging-automation-review-2026-12-29). The
  backup, secret-catalog and scheduler issues were resolved in the
  2026-12-30 follow-up; the infra CI-check gap remains. No launch-gate
  checkbox becomes complete from the 2026-12-29 review: real VAL-1/2 staging
  evidence is still required.
- **2026-12-29 — Mailtrap live delivery (operator confirmation):** the
  operator confirmed that live Mailtrap Email API messages are being sent and
  received at the intended mailbox addresses. This resolves the
  transport-delivery question. It is operator confirmation without an attached
  artifact, and it does not by itself confirm that the generated reset/
  verification/restore links land on the deployed frontend.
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
- [x] Replace deprecated `xss-clean` (removed from the dependency tree and
      middleware). The JSON API relies on schema validation, client output
      encoding and Helmet's strict CSP instead of mutating request payloads.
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
      them in staging. Values are now active in the reviewed production
      template, injected into the CDK task environment via `jwtIssuer`/`jwtAudience`,
      and covered by token-service unit tests; staging verification is still
      pending until the staging stack is redeployed.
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
- [x] Add an optional Mailtrap Email API transport (`MAILTRAP_TOKEN` selects
      the Mailtrap SDK transport instead of SMTP; SMTP remains the fallback),
      with config validation, runtime-secret file loading, doctor checks and
      mocked tests. The Render staging guide also documents the free-tier SMTP
      port block and the live SMTP port-2525 workaround. **Live operator
      confirmation (2026-12-29):** Mailtrap API messages are being sent and
      received at the intended mailbox addresses.
- [ ] Send a real reset/verification/restore email in staging and confirm the
      links land on the deployed frontend. Mailtrap delivery is confirmed, but
      the deployed-frontend link target still needs explicit confirmation.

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
- [x] Add a scheduled rating-cache reconciliation job. `reconcile-ratings`
      recomputes `ratingsAverage`/`ratingsQuantity` for every Tour and
      Attraction from visible, non-deleted reviews (rounded like the model
      setter), is scheduled every 6 hours, has worker/metrics/backlog and
      VAL-1 probe coverage, and has unit tests for drift, resets and no-op
      runs.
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
      backup and record the result. The S3 staging backup path now works
      (2026-12-30); running and recording the restore rehearsal remains open.

**Acceptance:** a staging failure produces an alert and a trace; the load test
meets the agreed p95 target at 2× expected launch traffic; a restore drill is
recorded. The instrumentation and harnesses are implemented; P0-07 remains open
until the staging baseline and restore-drill result are attached.

### P0-08 — API contract stability

- [x] Normalise response envelopes in a `v2` (keep `v1` compatible). `/v2`
      wraps JSON success as `{ status, data, meta? }` and errors as `{ status,
      error: { code, message, details? } }`; `/v1` is unchanged.
- [x] Introduce stable string error codes alongside numeric HTTP status.
- [x] Publish a static OpenAPI document at `/v1/openapi.json` and generate
      TypeScript schema types in `sdk/`; the generated dependency-free fetch
      client wrapper is in `sdk/client.ts` (`yarn sdk:generate`,
      `yarn sdk:typecheck`).
- [x] Add `Idempotency-Key` support. Actor-scoped keys now cover review,
      booking, payment, refund, payout and export creation; see
      [DATA_2_IMPLEMENTATION.md](./DATA_2_IMPLEMENTATION.md).
- [x] Fix the unusable root profile routes and the flat `POST /v1/reviews` path.
- [x] Add cursor pagination for large collections. Opt-in cursor mode
      (`pagination=cursor` + opaque `cursor`) covers tours, attractions,
      destinations, reviews, users and audit events with stable sort order,
      `nextCursor`, and `INVALID_CURSOR` validation; offset pagination is
      unchanged.

**Acceptance:** clients can rely on documented envelopes and error codes; the
OpenAPI document matches the integration tests; duplicate POSTs with the same
idempotency key have one effect. All P0-08 items are implemented: v1 offset
pagination, v2 normalized envelopes, cursor pagination, and the generated
TypeScript schema/client artifacts.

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
- [x] Security review of auth, uploads, CORS, and proxy configuration.
      Repository-level review in [SECURITY_REVIEW.md](./SECURITY_REVIEW.md)
      covers bearer/JWT auth, sessions, MFA and authorization, upload byte
      validation and route ordering, CORS allowlisting, trusted-proxy/HTTP-edge
      limits, and the production secrets baseline. Finding F-1 (raw webhook
      bodies walked by the Mongo sanitizer) is fixed with a regression test.
      Deployment-specific verification remains in the open staging smoke,
      secret rotation, backup/restore, rollback, alerting, and load-test items.

## Staging automation review (2026-12-29)

Scope: changes since the 2026-12-26 reconciliation through `82989d5` plus the
working-tree Render/Compose edits. This reviews repository automation only; it
does not change the launch verdict.

- **Mailtrap Email API transport (PR #89):** `MAILTRAP_TOKEN` selects the
  Mailtrap SDK transport and skips the SMTP-only doctor checks; the SMTP path
  remains the default fallback. Config validation, runtime-secret file loading,
  documentation and mocked unit tests are present. On 2026-12-29 the operator
  confirmed that live Mailtrap API messages are sent and received at the
  intended mailbox addresses. This resolves the transport-delivery question;
  the P0-03 check for links landing on the deployed frontend remains open.
- **AWS staging paths (PRs #87–#88, follow-ups #93–#96):** the ECS Fargate CDK
  stack (ADR 0001 topology) is deployed in `eu-north-1` behind the custom
  HTTPS domain `staging-api.phillipchapita.com` with an ACM certificate and
  HTTP → HTTPS redirect. Release `v1.0.0-rc.3` was published and deployed to
  ECS by `deploy-staging-ecs.yml` using the GitHub OIDC deploy role; the
  service runs two healthy API tasks and all 12 job heartbeats are healthy.
  `staging-validation.yml` run `52570391639` passed 8 checks with the optional
  Alertmanager check skipped; after the bearer-token-gated Alertmanager service
  was added, run `52708406898` passed all 9 live checks. The explicitly
  throwaway EC2/Compose path remains setup tooling only. A rollback drill and
  a real restore rehearsal against a staging backup are still unrecorded, so
  VAL-2 and the full 34-check VAL-1 evidence record remain open.
- **Dependencies and docs:** Joi 18.3.2 and the 2026-12-26
  OpenTelemetry/Sentry updates are in; the focused Mailtrap/config/deploy
  suites pass (4 suites, 31 tests) and `infra` builds with `npm run build`
  (tsc); `cdk synth` and `cdk deploy` were completed against the staging
  account on 2026-12-29/30. The Render staging guide explains the free-tier
  SMTP port block and the Mailtrap live SMTP port-2525 option; the dev
  Compose MongoDB host port is configurable via `MONGODB_HOST_PORT`.

Open issues before relying on the AWS staging path:

- [x] **Backup persistence — resolved 2026-12-30.**
      `scripts/backup-mongo.js` now accepts `BACKUP_OUTPUT_DIR=s3://…` and
      uploads the encrypted archive + manifest with `@aws-sdk/client-s3` +
      `@aws-sdk/lib-storage` (multipart, SSE AES256) before recording the
      `backup:mongodb` heartbeat. The CDK task definitions set
      `BACKUP_OUTPUT_DIR=s3://<backup-bucket>/mongodb` and `AWS_REGION`; the
      Alpine runtime image installs `mongodb-tools` for
      `mongodump`/`mongorestore`; the restore drill drops its disposable
      database via the MongoDB Node driver. Evidence (2026-12-30): the
      one-off backup ECS task exited 0 and wrote
      `mongodb/zim-tourism-20261229T170245307Z-030844b2.archive.gz.enc` and
      `.manifest.json` to the staging backup bucket; `operations.metrics` and
      `operations.scheduler_heartbeats` pass with all 12 heartbeats healthy.
      **Still open:** the real staging restore rehearsal (`P0-07`) and its
      recorded evidence.
- [x] **AWS staging secret catalog drift — resolved 2026-12-29.**
      `infra/secret-keys.json` now includes `MAILTRAP_TOKEN`; the runtime
      secret was seeded with all 20 keys (Mongo app/backup/heartbeat URLs,
      generated JWT/MFA/metrics/backup keys, provider credentials) and the
      task definitions inject them.
- [x] **No CI check covers `infra` — resolved 2026-12-30.** CI now has an
      `infra` job that runs `npm ci`, `npx tsc --noEmit` and `npx cdk synth`
      with no AWS credentials, using a committed `infra/cdk.context.json`;
      the offline synth was verified locally.
- [x] **Scheduler IAM / target shape — resolved 2026-12-30.** Both schedules
      now use EventBridge Scheduler's templated ECS target (cluster ARN with
      `ecsParameters` and `containerOverrides` input) and were live-tested:
      the worker schedule launched tasks every minute and the backup task ran
      successfully. No `ecs:TagResource` grant was needed for this path.
- [x] **Alertmanager visibility — resolved 2026-12-30.** A pinned
      `prom/alertmanager` Fargate service runs behind
      `https://staging-api.phillipchapita.com/alertmanager`; the ALB listener
      rule forwards only requests with `Authorization: Bearer <token>` and
      falls through to the API otherwise. The token is stored in SSM parameter
      `/zim-tourism/staging/alertmanager-token` and the GitHub secrets
      `STAGING_ALERTMANAGER_URL`/`STAGING_ALERTMANAGER_TOKEN` are set.
      `operations.alertmanager_visibility` passes (`activeCount: 0`). The
      service uses the default Alertmanager config, so a real on-call
      notification receiver (launch-gate alerting / `P0-07`) is still open.

Remaining staging items before VAL-1/2 evidence is complete:

- [ ] Run the full 34-check VAL-1 matrix and validate the evidence record.
- [ ] Record a rollback drill and a real restore rehearsal against the S3
      staging backup, then complete the VAL-2 load/soak evidence.
- [ ] Refresh the short-lived `STAGING_ADMIN_TOKEN` (30-minute access token)
      before validation runs; operator credentials are kept outside the repo.

[ecs-events-role]: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/CWE_IAM_role.html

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
- [x] Autocomplete and "similar tours" recommendations. Prefix autocomplete is
      at `GET /v1/search/autocomplete`; `GET /v1/tours/:tourId/similar` ranks
      public tours by shared attraction, category, difficulty, guides and price.
- [x] Reviews tied to completed bookings ("verified traveller"), reporting,
      and an admin moderation queue.
- [x] Guide/operator verification: licence, languages, specialties,
      availability, and ratings. `/v1/guides/me` self-service profile and
      verification submission; `/v1/guides` public directory shows verified,
      unexpired profiles with ratings derived from their tours;
      `/v1/admin/guides` verify/reject/suspend actions are audited.
- [x] Favourites/wishlists, itineraries, and recently viewed. Private
      `/v1/users/me/favourites`, `/wishlists`, `/itineraries` and
      `/recently-viewed` APIs with target validation, hydrated summaries,
      ownership checks and bounded collections.
- [x] Admin MFA, session listing/revocation, and refresh-token reuse detection.
      Sessions and reuse detection are in
      [AUTH_2_IMPLEMENTATION.md](./AUTH_2_IMPLEMENTATION.md); admin MFA and
      account-abuse backoff are in
      [AUTH_4_IMPLEMENTATION.md](./AUTH_4_IMPLEMENTATION.md).
- [x] Audit events for auth and admin actions, not only content lifecycle.

## P3 — Platform and scale

- [x] API keys/OAuth client credentials, scopes, quotas, and per-key usage
      dashboards for partners. OAuth tokens at `POST /v1/oauth/token`;
      `X-API-Key` or bearer auth; scopes `catalog:read`, `guides:read`,
      `usage:read`; per-minute/day quotas; `/v1/partner/*` endpoints;
      `/v1/admin/api-clients` management and `/usage` dashboard.
- [x] Signed outbound webhooks with retries and an event log.
      `/v1/admin/outbound-webhooks` endpoints, one-time signing secrets,
      HMAC-SHA256 signatures, delivery attempts log, exponential backoff, dead
      lettering, manual retry, and the `outbound-webhooks:deliver` worker job.
- [x] Redis for distributed rate limits, cache, and sessions. Optional
      `REDIS_URL` selects a Redis rate-limit store for all limiters and API
      client quotas (MongoDB fallback), a Redis JSON cache for discovery reads,
      and a short-TTL session-listing cache; MongoDB remains authoritative for
      session and auth state.
- [x] BullMQ (or equivalent) for purge/reconcile/email/webhook jobs. The
      Mongo-backed single worker runtime in
      [ADR 0002](./adr/0002-worker-runtime.md) provides leases, fencing,
      retries and job accounting; no Redis/BullMQ broker is used.
- [x] Migrations framework and a schema-change runbook. Tracked migrations in
      `migrations/` are applied by `yarn migrate status|up|down` with
      checksum drift detection, a `schema-migrations` lock, dry-run/`--to`
      support, and a `schemamigrations` tracking collection. The expand/contract
      runbook is in [OPERATIONS.md](./OPERATIONS.md#schema-migrations); legacy
      `migrate:indexes`, `migrate:refunds`, and `migrate:fin4` scripts remain
      for databases predating the framework.
- [x] Data export/DSAR, consent records, and retention controls. Granular
      marketing consent with policy versioning/history and notification/
      unsubscribe synchronization; self-service JSON access exports; an
      admin-reviewed erasure workflow with immediate anonymization/purge,
      personal-data cleanup, and documented financial/audit retention
      exceptions; privacy-request due/retention configuration; and the
      processing inventory/retention schedule in [PRIVACY.md](./PRIVACY.md).
      Covered by the seven privacy integration tests and the consent backfill
      migration.
- [~] Data-protection legal review and DPO/controller sign-off aligned with
      Zimbabwe's Cyber and Data Protection Act. The technical compliance
      mapping and operator checklist are in [PRIVACY.md](./PRIVACY.md), but
      legal counsel review, controller registration/licensing, DPO appointment,
      processor agreements, the public privacy notice, and the breach
      notification contact/register remain operator or counsel actions.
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
