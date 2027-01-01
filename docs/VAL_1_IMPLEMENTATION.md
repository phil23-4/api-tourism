# VAL-1 implementation notes — staging end-to-end validation

Date: 2026-12-25

This change implements the **validation kit and evidence gate** for `VAL-1`
(staging end-to-end validation) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

**Status: repository validation harness and local synthetic rehearsal
implemented; real staging evidence is still required.** This environment has
no staging deployment, test-mode Stripe/Paynow/SMTP credentials, HTTPS proxy,
real collector/DSN, or production-like staging backup. The VAL-1 checkboxes in
the remediation plan therefore remain open until an operator runs the matrix
against staging and records the evidence.

## Render + Atlas staging path

For the selected Render staging + Atlas M10 target, the concrete setup and
immutable-release deploy steps are in
[Render staging setup](./RENDER_STAGING_SETUP.md). It covers the Atlas
staging cluster/users/backup policy, Render network allowlist, GHCR registry
credential, image-backed web service, worker/backup cron jobs, observability
and the GitHub `staging` environment secrets. Validate the staging deploy with
[deploy-staging-render.yml](../.github/workflows/deploy-staging-render.yml);
that workflow sends the release manifest's digest-pinned image to Render and
polls the deploy until `live` before checking `/health` and `/ready`.

## Deliverables

- [scripts/val1-staging-probe.js](../scripts/val1-staging-probe.js) — guarded
  black-box probe for a live staging deployment: `/health`, `/ready`, security
  headers, anonymous-route rejection, public read, `/metrics`, scheduler
  heartbeats for all 14 scheduled jobs, and optional Alertmanager visibility. It refuses
  production (`VAL1_ENVIRONMENT=production`), requires HTTPS except for an
  explicitly allowed localhost rehearsal, and writes a JSON evidence report.
- [.github/workflows/staging-validation.yml](../.github/workflows/staging-validation.yml)
  — manual GitHub `staging` environment workflow that runs the probe and
  uploads its JSON artifact. Required environment secrets are described below.
- [deploy/val1-staging-matrix.example.json](../deploy/val1-staging-matrix.example.json)
  — reviewed matrix of **34 checks across 6 groups** (`auth`, `data`, `stripe`,
  `paynow`, `messaging`, `operations`), mapping every VAL-1 requirement to the
  local Jest suites that cover its parity behavior. Those local suites are
  parity evidence only; each check also needs a staging observation.
- [scripts/val1-staging-evidence.js](../scripts/val1-staging-evidence.js) —
  emits the per-check evidence template and refuses to report success unless
  all 34 checks are passed with evidence, the metadata identifies a staging
  HTTPS URL and 40-character release commit, provider credentials are marked
  `test-mode`, and the real proxy/network configuration is confirmed.
- [docs/val1-local-probe-result.json](./val1-local-probe-result.json) — local
  synthetic probe record (not staging evidence).
- `yarn validate:staging` and `yarn validate:staging:evidence` package commands.
- [scripts/render-staging-deploy.js](../scripts/render-staging-deploy.js) and
  [.github/workflows/deploy-staging-render.yml](../.github/workflows/deploy-staging-render.yml)
  — Render-specific staging deployment: sends the release manifest's
  digest-pinned image through the Render API, polls the deploy until `live`,
  verifies the resolved image, and requires `/health` and `/ready` 200. Setup is
  in [Render staging setup](./RENDER_STAGING_SETUP.md).
- New tests: `tests/unit/config/val1Matrix.test.js`,
  `tests/unit/utils/val1StagingProbe.test.js` and
  `tests/unit/utils/renderStagingDeploy.test.js`.

## Live staging probe

The probe takes environment configuration (never command-line secrets), so the
token values stay in the managed secret store or CI environment:

```bash
VAL1_BASE_URL='https://staging-api.example.com' \
VAL1_ENVIRONMENT=staging \
VAL1_OPERATOR='name/ticket' \
VAL1_CANDIDATE_RELEASE='v1.4.0' \
VAL1_METRICS_TOKEN='...' \
VAL1_ADMIN_TOKEN='...' \
VAL1_ALERTMANAGER_URL='https://alertmanager.staging.example.com' \
VAL1_EXPECTED_ALERT='ZimTourismDatabaseNotReady' \
VAL1_REQUIRE_OPERATIONS=true \
VAL1_CHECK_HTTP_REDIRECT=true \
VAL1_REPORT_PATH='val1-staging-probe.json' \
  node scripts/val1-staging-probe.js
```

Or dispatch **Staging Validation Probe** in GitHub Actions with the `staging`
environment configured. Its secrets are `STAGING_BASE_URL`,
`STAGING_ADMIN_TOKEN`, `STAGING_METRICS_TOKEN`, `STAGING_ALERTMANAGER_URL`, and
`STAGING_ALERTMANAGER_TOKEN`.

The probe checks:

| Check | What must be true |
| --- | --- |
| `http.liveness` | `/health` 200, `status=ok`, request ID present |
| `http.readiness` | `/ready` 200, status ok, database connected |
| `http.security_headers` | Helmet headers present, `nosniff`, frame policy, no `x-powered-by`; HSTS over HTTPS |
| `http.https_redirect` | Plain HTTP returns 301/308 to HTTPS (internet-facing staging) |
| `api.anonymous_protected_route_rejected` | anonymous `/v1/auth/sessions` returns 401 `UNAUTHORIZED` |
| `api.public_read` | public `/v1/tours?limit=1` returns the documented success envelope |
| `operations.metrics` | authenticated `/metrics` 200, database-ready 1, all 14 job interval series, success heartbeats, HTTP metrics |
| `operations.scheduler_heartbeats` | `/v1/admin/jobs` lists every registered job with no stale/degraded/never-run state |
| `operations.alertmanager_visibility` | optional active alert name is visible in Alertmanager |

`VAL1_ADMIN_TOKEN` needs `jobs.read`; `VAL1_METRICS_TOKEN` must match the
staging `METRICS_TOKEN`; an Alertmanager URL/token is optional. If
`VAL1_REQUIRE_OPERATIONS=true`, missing metrics/admin configuration is a
failure, not a skip. The probe is read-only.

### Local synthetic probe rehearsal

On 2026-12-25 the probe ran against a local seeded MongoDB plus a local
`NODE_ENV=test` API server with mock payment/notification providers, a
temporary admin token, metrics token, and all 13 scheduler heartbeats populated:

- 7 checks passed: liveness, readiness, security headers, anonymous rejection,
  public read, metrics, all 13 scheduler heartbeats healthy;
- 2 checks skipped by design: HTTPS redirect (local HTTP) and Alertmanager
  visibility (no Alertmanager);
- no production/staging result is claimed. The record is
  [val1-local-probe-result.json](./val1-local-probe-result.json).

## Requirement coverage and runbook

Every matrix check must be marked `passed` with evidence. The local Jest
suites below already cover the same behaviors as parity evidence; during a
real staging run the operator exercises them against the deployed endpoint and
records the observed response/artifact.

### Auth (`auth.*`)

Local parity suites: `tests/integration/auth.test.js`,
`authHardening.test.js`, `sessions.test.js`, `sessionPolicy.test.js`,
`mfa.test.js`, `emailChange.test.js`.

Staging runbook:

1. Use a unique staging identity per run (for example
   `val1-<run>-user@example.com`). Register, then retrieve the
   `auth.verify_email` notification through
   `GET /v1/admin/notification-outbox?recipient=<email>&type=auth.verify_email`
   and its detail endpoint to read the one-time `payload.token`; confirm the
   link points at the staging `CLIENT_URL`. Verify the email and log in.
2. Refresh once and confirm a new access token works. Exercise logout and
   confirm the session's refresh token is rejected. Open two sessions, list
   `/v1/auth/sessions`, revoke one session and verify its access token is
   immediately rejected; revoke the remaining sessions.
3. Request forgot-password, retrieve the reset message from the staging test
   mailbox/outbox, reset the password, verify the old password fails and the
   new password works. Do not print token values in the evidence record.
4. With MFA enabled for a staging test user only: setup → TOTP confirm → login
   challenge → verify → recovery-code challenge → disable. Record recovery-code
   count/consumption, not the secrets or codes.
5. Request an email change to a fresh staging address, cancel it and confirm
   the pending token is invalid; request again, consume the confirmation token
   from the new address, verify the new address logs in and old sessions are
   revoked. Confirm the notice went to the original address.

### Data (`data.*`)

Local parity suites: `tour.test.js`, `media.test.js`, `softDelete.test.js`,
`deletionBatches.test.js`, `dataLifecycleSafety.test.js`,
`data2Boundaries.test.js`, `permissions.test.js`, `ops2WorkerRuntime.test.js`.

Staging runbook:

1. Read a public tour. As an admin/owner create a disposable tour or review,
   update it, and read back the updated values.
2. Upload a small test image through `/v1/media`; confirm storage and metadata
   creation and cleanup of the staging test asset.
3. Soft-delete a disposable resource, confirm it disappears from normal reads,
   create/approve the restore request, and confirm the resource is restored.
4. Run the retention/purge worker as the staging platform one-off task with the
   staging configuration; confirm only expired deleted records are purged and
   the audit/deletion batch is recorded. Do not lower production retention to
   force a staging pass.
5. With a second staging user, attempt to read/update the first user's booking
   or protected resource and confirm 403/404 without data leakage.

### Stripe (`stripe.*`)

Local parity suites: `payment.test.js`, `providerOutcomeAndDisputes.test.js`,
`refundInvariants.test.js`, `payoutAccount.test.js`,
`reconciliation.test.js`, `webhookEvents.test.js`.

Staging runbook (Stripe **test-mode** keys only, staging-only webhook secret):

1. Create a booking and Stripe test-mode PaymentIntent; confirm success through
   the real Stripe test flow and verify booking/payment/ledger state by API and
   admin ledger screen. Repeat with a declined card / failure and a cancelled
   intent.
2. Check timeout-then-retry/idempotency with the staging fault-injection hook
   (or an operator-approved Stripe test clock / retry) and verify one payment,
   one ledger charge, and a safe reconciliation outcome.
3. Use the Stripe test-mode webhook secret to resend a signed event twice and
   deliver an older failure event after success. Confirm the duplicate is
   acknowledged once and the out-of-order event cannot downgrade a paid booking.
4. As an admin, issue a partial and then a full refund through the API and
   verify payment status, refund records, ledger entries, and invoice amounts.
5. Trigger a Stripe test-mode dispute; verify booking payout hold, ledger debit,
   and idempotent convergence after out-of-order dispute events.
6. Create a manual payout within ledger balance, mark it paid, and verify the
   payout ledger entry. Confirm Connect onboarding/transfer status through a
   staging test account.
7. Import/run a staging settlement reconciliation and confirm matched records
   and open exceptions are visible; do not leave unresolved exceptions.

### Paynow (`paynow.*`)

Local parity suites: `payment.test.js`, `refundInvariants.test.js`,
`reconciliation.test.js`.

Staging runbook (Paynow test integration credentials only):

1. Exercise web checkout (`paynow`) and express mobile methods (`ecocash`,
   `onemoney`, `innbucks`) with a staging test phone; confirm redirect/instruction
   response and a successful webhook completion.
2. Poll the payment with `POST /v1/payments/:id/sync` and confirm the result
   converges without duplicate ledger entries.
3. Deliver an invalid-hash webhook and an amount-mismatch webhook; confirm both
   are rejected and the payment stays unchanged.
4. Issue a Paynow refund and complete it manually with the test evidence
   reference; verify pending→succeeded transition and invoice/ledger updates.
5. Run Paynow reconciliation against the staging settlement feed and record
   matches/exceptions.

### Messaging (`messaging.*`)

Local parity suites: `notification.test.js`, `notificationOutbox.test.js`,
`notificationTemplates.test.js`, `announcementInbox.test.js`,
`ops2WorkerRuntime.test.js`.

Staging runbook:

1. Trigger a verification/reset/email-change message and confirm real SMTP
   delivery to the staging test mailbox, not just an outbox row; verify link
   origin is staging `CLIENT_URL`.
2. Run the `notifications:schedule` worker against a staging booking whose
   departure/reminder window is configured for the rehearsal; confirm reminder
   and review-request notifications are enqueued, sent once, and have correct
   deduplication keys.
3. Update notification preferences to opt out of a category, trigger the
   corresponding notification, and confirm it is skipped. Exercise the
   unsubscribe confirmation + POST token and confirm the preference is stored
   and the token cannot be reused.
4. Leave SMS/WhatsApp disabled unless explicitly enabled with approved provider
   templates and test numbers; if enabled, send one of each and record provider
   IDs. Do not send to real customers.

### Operations (`operations.*`)

Local parity suites: `jobs.test.js`, `ops2WorkerRuntime.test.js`,
`ops3Observability.test.js`, `observability.test.js`, `health.test.js`,
`backupPolicy.test.js`; local restore evidence is
[ops4-restore-rehearsal-result.json](./ops4-restore-rehearsal-result.json).

Staging runbook:

1. Run the live probe with `VAL1_REQUIRE_OPERATIONS=true`; require all 14 jobs
   to be registered and healthy, required heartbeat metrics present, and
   database-ready 1.
2. Force one stale job lock in staging (approved staging task/operator
   procedure), run the worker, and confirm stale recovery with the expected
   fence/reclaim audit; do not fake evidence with a production lock.
3. Trigger a controlled readiness/5xx condition on staging and confirm the
   alert fires in Alertmanager, reaches the staging on-call receiver, and the
   probe finds it with `VAL1_EXPECTED_ALERT` (use `VAL1_ALERTMANAGER_URL` and
   token). Clear the condition afterwards.
4. Confirm an API request produces a trace at the staging collector and a
   Sentry test event at the staging project/DSN; capture trace/event IDs and
   timestamps, not secrets.
5. Run the OPS-4 restore rehearsal against a real production-like staging
   archive into `_restore_drill`; record elapsed time, data-loss window,
   collection/index counts, `/ready`, and representative read/write. Verify the
   chosen restore was not the local synthetic backup.

## Evidence gate for the staging operator

After running the matrix, copy the template and fill every check with an
observed timestamp and evidence path/URL (response excerpt, workflow run,
mailbox message ID, provider event ID, dashboard/screenshot link, restore
record):

```bash
node scripts/val1-staging-evidence.js --template > /tmp/val1-staging-evidence.json
# Run the probes/scenarios above, fill the evidence, then:
node scripts/val1-staging-evidence.js --validate /tmp/val1-staging-evidence.json
```

The validator exits non-zero for missing/duplicate/unknown check IDs, missing
metadata, a non-HTTPS staging URL, non-test provider mode, `environment` other
than `staging`, unconfirmed proxy/network verification, any `pending`, `failed`
or `blocked` check, or a passed check with no timestamp/evidence. Only a
successful validator run can back the final `VAL-1` go/no-go record. Never
commit secrets, tokens, card numbers, or customer data.

## Local verification

Run on 2026-12-25 with Node.js 26 and isolated MongoDB:

| Check | Result |
| --- | --- |
| Full Jest suite | **121 suites / 810 tests passed** |
| `yarn lint` | Passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier on changed JS and `git diff --check` | Passed |
| Local VAL-1 probe | 7 passed, 2 skipped (HTTPS redirect, Alertmanager unavailable locally) |
| Local scheduler heartbeat probe | 13/13 jobs healthy, all expected metrics present |
| Provider/auth/data/messaging local parity | Existing Jest suites listed in the matrix passed |

The full staging run with test-mode provider credentials, real proxy/network,
real collector/DSN, and a production-like staging backup has **not** been
executed. This is the remaining VAL-1 operator gate; the matrix, probe,
workflow, and evidence validator are ready for that run.
