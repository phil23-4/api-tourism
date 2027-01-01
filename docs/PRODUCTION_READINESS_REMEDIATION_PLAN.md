# Production Readiness Remediation Plan

Status: **Phase 0 (`BASE-1`), `FIN-1` through `FIN-5`, `AUTH-1` through
`AUTH-4`, `DATA-1`, `DATA-2`, and `OPS-1` through `OPS-5` implemented on
2026-12-25. The VAL-1 validation kit and local synthetic rehearsal are
implemented. FIN-5 staging/synthetic validation and cross-domain transaction
coverage noted under FIN-1, OPS-4 production PITR enablement and real-backup
staging rehearsal, OPS-5 first live platform deploy/rollback execution, the
real VAL-1 staging run, and later work packages remain pending; overall launch
verdict remains no-go.**

Baseline: `4413da4` (merged into `origin/master` by PR #51), assessed
2026-12-24. See [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) for the
existing launch checklist.

## 1. Objective and exit standard

The API is not ready for customer traffic or live payment credentials. This
plan closes the defects found in the production-readiness assessment, in an
order that removes financial and account-takeover risk before broader
operational work.

Production-ready means:

- Every P0 work package below is complete and independently reviewed.
- Every reproduced defect has a regression test that fails on the baseline and
  passes after the fix. Concurrency tests use deliberate interleavings, not
  sleeps.
- `yarn lint`, the full test suite, `yarn audit:prod`, generated-contract drift
  checks, and the container security workflow pass on the candidate commit.
- Staging provider tests, the 2× load test, a restore from a real backup, and a
  rollback have recorded results.
- No unwaived High/Critical security or financial-integrity finding remains.

Until the Phase 1 gate is met, do not enable live payment keys, import
customer balances, or advertise payment availability.

## 2. Delivery rules

1. **Reproduce first.** Add the failing test or executable probe before changing
   production code. Keep the probe output with the PR.
2. **One invariant per work package.** Do not mix unrelated refactors into the
   financial state-machine changes.
3. **Transactions where writes span documents.** The target database must be a
   replica set. Keep external provider calls outside the database transaction;
   persist intent before the call and reconcile the outcome afterwards.
4. **External calls can have an unknown outcome.** Never map a timeout or
   connection loss to a definitive failure.
5. **No test against a non-test database.** Tests must not inherit the
   production-labelled local `.env`. Pin the test environment explicitly.
6. **Backward compatibility.** Keep the `v1` response contract unless a
   separately approved versioned change is made. All schema changes get a
   forward migration, a dry run, and a rollback note.
7. **Fail closed on money and access.** If an operation cannot establish its
   outcome, leave it pending for reconciliation; do not grant credit, release
   inventory, or pay out on ambiguity.

## 3. Workstream summary and order

| ID | Work package | Relative size | Depends on |
| --- | --- | --- | --- |
| `BASE-1` | Safety freeze and isolated test harness | M | — |
| `FIN-1` | Atomic booking lifecycle and inventory | L | BASE-1 |
| `FIN-2` | Refund caps, invoices, and credit notes | L | BASE-1 |
| `FIN-3` | Uncertain provider outcomes, disputes, and late success | L | FIN-1, FIN-2 |
| `FIN-4` | Gift-card, payout, and reversal invariants | L | FIN-1, FIN-2 |
| `FIN-5` | Financial invariants, reconciliation, and closure checks | M | FIN-1–FIN-4 |
| `AUTH-1` | Remove custom-role escalation | S | BASE-1 |
| `AUTH-2` | Atomic session rotation and revocation | M | BASE-1 |
| `AUTH-3` | Verified email-change flow | M | AUTH-2 |
| `AUTH-4` | Account-abuse controls, admin MFA, and credential hardening | M | BASE-1 |
| `DATA-1` | Soft-delete, purge, and restore safety | M | BASE-1 |
| `DATA-2` | Boundary checks, exports, idempotency, and pagination | M | BASE-1 |
| `OPS-1` | Production topology, secrets, and release artifacts | M | — |
| `OPS-2` | Scheduled workers, leases, and job accounting | L | OPS-1 |
| `OPS-3` | Runtime observability and alerting | M | OPS-1 |
| `OPS-4` | Backup, point-in-time recovery, and restore rehearsal | M | OPS-1 |
| `OPS-5` | Supply-chain and deployment automation | M | OPS-1 |
| `VAL-1` | Staging end-to-end validation | L | FIN-3–FIN-5, AUTH-1–AUTH-4, OPS-2–OPS-4 |
| `VAL-2` | Load, failure, rollback, and restore evidence | M | OPS-4, OPS-5 |
| `VAL-3` | Documentation refresh and final go/no-go review | S | all |

Start `FIN-*`, `AUTH-*`, `DATA-*`, and `OPS-*` as parallel workstreams after
`BASE-1`, but **treat this as a hard launch gate**:

1. **Gate 0:** baseline and isolated test harness are in place.
2. **Gate 1:** `FIN-1` through `FIN-5` are complete. No live payment traffic
   before this gate.
3. **Gate 2:** `AUTH-*` and `DATA-*` are complete; security review signs off.
4. **Gate 3:** production topology, workers, monitoring, and restore capability
   are demonstrated in staging.
5. **Gate 4:** `VAL-*` evidence is attached; final go/no-go is recorded.

## 4. Phase 0 — stop the exposure and build a safety net

### BASE-1 — Safety freeze and isolated test harness

- [ ] Record the no-live-payments decision in the release tracker. Keep payment
      features disabled for customer traffic until Gate 1.
- [ ] Move the assessment findings into tracked P0 issues with an owner,
      evidence link, and the acceptance test named below.
- [x] Make test startup independent of the repository `.env`; provide an
      explicit `test` environment file or isolated Jest environment and keep the
      `_test` database guard. The current local `.env` is production-labelled.
- [x] Update the CI MongoDB setup and test overlays to a single-node replica
      set and initiate it before tests. Add a transaction-harness test that
      commits and rolls back multi-document writes; per-path transaction
      assertions belong with each financial fix.
- [x] Add test helpers for deterministic interleaving: start two operations,
      wait until both have completed their read, then release both writes. Add
      helpers for provider timeout, provider-success-response-lost, duplicate
      webhook, and process-restart recovery.
- [x] Preserve current `v1` behavior while adding new states/fields behind
      backward-compatible defaults.

**Exit:** CI proves tests cannot reach a non-test database and can execute
multi-document transactions. No production code behavior changes in this task.

## 5. Phase 1 — financial correctness

### FIN-1 — Atomic booking lifecycle and inventory

Status: **Booking state and inventory implemented; cross-domain transaction
coverage remains partial** — see
[FIN_1_IMPLEMENTATION.md](./FIN_1_IMPLEMENTATION.md).

Current failure: cancellation is a read-check-save sequence; two concurrent
cancels both release capacity. Payment success and expiry also write back a
stale booking document.

- [x] Define one transition table for `pending`, `confirmed`, `completed`,
      `cancelled` and `no-show`, including who may trigger each transition.
- [x] Implement each transition as one conditional atomic claim on the current
      status (and a version/updated marker where needed). Side effects run only
      after the caller wins the claim.
- [x] Make capacity release exactly-once. Add a persisted release marker (or an
      equivalent guarded inventory update) and include the marker in every
      cancellation/expiry path before the departure is incremented.
- [x] Replace whole-document booking saves in payment and expiry side effects
      with a recomputation helper that derives totals from stored payments and
      applies a conditional update. Do not overwrite a concurrent status change.
- [~] Put the booking claim, capacity update, ledger/credit updates, and audit
      writes in one MongoDB transaction where they remain local. If a provider
      action is required, commit the local intent and let an idempotent worker
      perform the external call.
      The booking claim and capacity update are transactional; provider calls
      and cross-domain refund/ledger follow-up effects remain post-commit
      idempotent operations to be completed by FIN-2 through FIN-5.
- [x] Add the following race tests:
      `cancel/cancel`, `cancel/confirm`, `cancel/payment success`,
      `expire/payment success`, `complete/cancel`, and `booking-create failure
      after capacity reservation`. Assert capacity never exceeds its original
      value and never leaks.
- [x] Add an invariant check that reconstructs reserved places from active
      bookings and compares them with each departure.

**Exit:** the reproduced `capacity 4 → remaining 7` case cannot occur; all race
tests pass; a failed multi-step transition leaves either the old or new state,
never a partial one.

### FIN-2 — Refund caps, invoices, and credit notes

Status: **Implemented** — see [FIN_2_IMPLEMENTATION.md](./FIN_2_IMPLEMENTATION.md).

Current failures: the refund cap ignores pending refunds and is enforced per
payment rather than per booking; credit-note updates are lost under concurrency;
invoices do not reflect refunds.

- [x] Introduce an explicit refund reservation on a payment, or an equivalent
      atomic aggregate guard. Creation must reserve amount against
      `received − refunded − reserved`; completion must claim the reservation
      and must not increment past the payment total.
- [x] Enforce the cancellation-policy cap across **all** payments belonging to
      the booking, including pending refunds, and share that calculation between
      cancellation and operator-created refunds.
- [x] Make completion conditional on an allowed current status. Permit manual
      completion only for manual/Paynow refunds with an evidence reference; a
      failed refund cannot be completed without a verified provider outcome.
- [x] After any refund, recompute booking `paymentStatus`/`refundStatus` from the
      full set of payments and refunds, not from the single changed payment.
- [x] Refresh or issue the appropriate invoice/credit note when a refund
      completes; ensure a fully refunded invoice cannot display as fully paid.
- [x] Add tests for concurrent full/partial refunds, split deposit/balance
      payments with a less-than-100% policy, pending plus completed refunds,
      manual-completion restrictions, and status recomputation.

**Exit:** refunded + reserved never exceeds received for any payment or booking;
the invoice balance always equals its source payments and credit notes.

### FIN-3 — Uncertain provider outcomes, disputes, and late success

Status: **Implemented** — see
[FIN_3_IMPLEMENTATION.md](./FIN_3_IMPLEMENTATION.md).

Current failures: a timeout is recorded as a definitive failure, the request
idempotency record is deleted, and a retry uses a new local/provider key.
Chargebacks against ordinary payments are ignored, and late overpayments are not
refunded.

- [x] Add an explicit `unknown`/`requires_reconciliation` state to payment and
      refund attempts. Persist the local attempt and its provider idempotency
      key before calling the provider.
- [x] On timeout, connection loss, or 5xx after the provider may have accepted
      the request, keep that same attempt. Retries must reuse its local record
      and provider key; never create a second provider operation for the same
      logical request.
- [x] Change request idempotency so a 5xx/timeout does not delete the key or
      allow unrelated re-execution. Preserve the original outcome as unknown or
      retryable, and let domain keys resolve it.
- [x] Include failed, cancelled, and unknown payments/refunds in reconciliation
      lookback. If a late success arrives after another payment settled or after
      cancellation, record the full receipt and create an excess-refund or
      refund-owed adjustment automatically.
- [x] Add Stripe dispute handling for ordinary payments (created, funds
      withdrawn, closed/won): debit/reinstate the ledger, put the booking
      payable balance on hold, and block affected payouts. Keep handling
      idempotent by provider object ID.
- [x] Process external partial refunds by provider refund ID and their own
      amount, not by subtracting a cumulative event total. Handle partial
      transfer reversals by actual reversed amount.
- [x] Add tests for a timeout followed by a successful retry, a provider replying
      after the timeout, two concurrent refunds, duplicate/out-of-order
      webhooks, late success, chargeback, partial refund, and partial reversal.

**Exit:** no provider outcome can create a duplicate refund/charge or an
unrecorded debit. Every unknown attempt appears in reconciliation and cannot be
silently overwritten.

### FIN-4 — Gift-card, payout, and reversal invariants

Status: **Implemented** — see
[FIN_4_IMPLEMENTATION.md](./FIN_4_IMPLEMENTATION.md).

Current failures: concurrent gift-card redemptions debit cards twice but credit
the booking once; payout affordability is checked before the payout row exists;
gift-card reversal caps are check-then-insert.

- [x] Put the card debit, booking credit, gift-card transaction, and ledger
      entry in one transaction. Use the resulting guarded booking state to
      derive status, paid amount, and confirmation.
- [x] Add a retryable redemption operation key so an API retry cannot consume a
      second card or apply a second credit.
- [x] Make card void conditional on the version/status read; do not let a
      whole-document save overwrite a concurrent redemption.
- [x] Handle cancellation of gift-card-funded bookings by restoring credited
      value according to policy (or issuing an explicit credit), rather than
      reporting a zero refund.
- [x] Reserve payout funds atomically at creation and re-check available funds
      before settlement. Include provider fees, refunds, disputes, and
      gift-card liabilities in the availability calculation.
- [x] Remove the `providerAccountId` bypass: always resolve a recipient's
      connected account and require onboarding complete, payouts enabled, and
      active status.
- [x] Make credit-note and invoice-void state changes conditional increments /
      conditional status claims. Reject concurrent credit-total overflow.
- [x] Reserve gift-card reversal amounts atomically on the order (including for
      a resumed pending reversal), and apply card debit and ledger entries
      through a recoverable idempotent operation.
- [x] Add the gift-card redemption, payout, credit-note, and reversal race tests
      as well as a failure-between-writes test for each.

**Exit:** customer credit is conserved across all concurrent redemption and
cancellation paths; no payout can exceed settled, unreserved funds; no invoice
can be credited beyond its total.

### FIN-5 — Financial invariants, reconciliation, and closure checks

Status: **Code implemented** — see
[FIN_5_IMPLEMENTATION.md](./FIN_5_IMPLEMENTATION.md). The restored-staging and
synthetic high-concurrency validation remains a release-owner operational gate.

- [x] Add a read-only financial-integrity report that checks:
      payment received/refunded totals, booking paid/due/gift-card credit,
      gift-card balance and transactions, invoice totals and credit notes,
      ledger dedupe keys, and payout availability.
- [x] Add reconciliation queries based on missing or mismatched ledger keys, not
      only on recent statuses. Cover succeeded payments older than 24 hours,
      paid gift-card orders without a delivery side effect, and interrupted
      refunds.
- [x] Record item-level success/failure counts and stale work count for every
      financial job. A run with failed items must not report a clean success.
- [x] Post provider fees and dispute adjustments to the ledger; document the
      definition of cash, liability, and available-to-payout.
- [ ] Run the invariant report against a restored staging snapshot and a
      synthetic high-concurrency dataset before launch.

**Exit:** invariant report has zero unexplained differences; every difference
has an owner-visible alert and a safe replay path.

## 6. Phase 2 — identity, authorization, and account safety

### AUTH-1 — Remove custom-role escalation

Status: **Implemented** — see
[AUTH_1_IMPLEMENTATION.md](./AUTH_1_IMPLEMENTATION.md).

Current failure: role assignment compares only granular permissions and ignores
legacy route rights, allowing a `roles.manage`-only custom role to self-assign
`guide`/`leadGuide` (or a broad role to self-assign `admin`).

- [x] Represent effective permissions as the union of granular permissions and
      legacy rights and use that one resolver for grant, manage, and route
      checks.
- [x] Reject assignment/removal of any role whose effective rights exceed the
      actor's rights, including legacy rights. Apply this to user role changes
      and custom-role create/update.
- [x] Add a role-change audit test for the effective before/after rights.
- [x] Add tests for a `roles.manage`-only actor assigning `guide`, `leadGuide`,
      and `admin`, and for an all-granular actor assigning `admin`.

**Exit:** no actor can acquire a right it did not already hold through role
assignment; these tests fail on the baseline.

### AUTH-2 — Atomic session rotation and revocation

Status: **Implemented** — see
[AUTH_2_IMPLEMENTATION.md](./AUTH_2_IMPLEMENTATION.md).

Current failure: refresh validates the token and then upserts the session by ID;
a refresh can recreate a concurrently revoked session. Concurrent refreshes can
also revoke every session through reuse detection.

- [x] Create a session row only at login/MFA completion. Rotation must claim the
      existing row atomically using the presented token plus user/type/expiry
      predicates and must never upsert.
- [x] Issue tokens only when the atomic claim wins. Add a per-family token
      history or bounded grace rule so a legitimate simultaneous refresh is
      distinguishable from reuse of a revoked token.
- [x] Keep access tokens tied to the session row, so revocation invalidates
      them immediately.
- [x] Add tests for refresh versus logout/session delete, refresh versus admin
      revoke, two concurrent refreshes, and a genuinely reused old token.

**Exit:** a revoked session cannot be recreated; at most one concurrent refresh
succeeds without revoking an unrelated active session.

### AUTH-3 — Verified email-change flow

Status: **Implemented** — see
[AUTH_3_IMPLEMENTATION.md](./AUTH_3_IMPLEMENTATION.md).

Current failure: a signed-in user can change their own email without
re-authentication or verification. Because login does not require a verified
email, a stolen access token can become permanent takeover.

- [x] Keep the canonical email and current verification state unchanged while a
      change is pending. Store the proposed address in a pending-email field.
- [x] Require the current password (and MFA when enabled) to request a change.
      Send a verification link to the new address and a notification to the old
      address; do not send password-reset tokens to the unverified address.
- [x] Promote the new email only after the token is consumed. Expire old
      verification/reset tokens and revoke other sessions at that point. Provide
      a cancel-pending path.
- [x] Remove the legacy self-update path for email, or route it through this
      flow. Keep admin changes explicitly audited and subject to the same
      verification rule unless a documented break-glass procedure applies.
- [x] Ratify and test the login rule for unverified accounts; no password-reset
      flow may deliver to an unverified address.

**Exit:** a stolen access token cannot change the account's login email without
the current credential and control of the new mailbox.

### AUTH-4 — Account-abuse controls, admin MFA, and credential hardening

Status: **Implemented** — see
[AUTH_4_IMPLEMENTATION.md](./AUTH_4_IMPLEMENTATION.md).

- [x] Add a shared rate-limit store (Redis or equivalent) and key controlled
      quotas by both account and IP. Apply per-account exponential backoff to
      password login, MFA challenge creation/verification, forgot-password, and
      verification resend. Do not reset MFA attempts when a new challenge is
      created.
- [x] Add dedicated success-counted limits for forgot-password and verification
      resend, keyed by normalized email and IP; add an outbound-email worker so
      mailbox/ SMTP load is durable and observable.
- [x] Make admin MFA required by default in production (or by an explicit
      production startup requirement), and require an independent
      `MFA_ENCRYPTION_KEY` with a documented versioned rotation path. Rotating
      `JWT_SECRET` must not destroy MFA credentials.
- [x] Move password hashing to a calibrated modern function (Argon2id if
      operationally practical; otherwise bcrypt cost at least 10 with a measured
      target). Enforce the 72-byte bcrypt limit (or pre-hash) and test the
      boundary.
- [x] Perform a dummy password hash for unknown users and equalize response
      timing.
- [x] Enforce the last-role-manager invariant in role change, deactivation, and
      soft deletion, using one atomic guard.
- [x] Add tests for concurrent last-admin removal, distributed throttling,
      MFA reset/re-enrollment, and long passwords.

**Exit:** no account can be brute-forced indefinitely, no admin credential can
be lost through key rotation, and the last administrator cannot be removed.

## 7. Phase 3 — data lifecycle and boundary correctness

### DATA-1 — Soft-delete, purge, and restore safety

Status: **Implemented** — see [DATA_1_IMPLEMENTATION.md](./DATA_1_IMPLEMENTATION.md).

- [x] Claim a record for purge atomically before deleting it; condition every
      hard delete on it still being deleted and not restored. Re-check pending
      restore requests after claiming. Restore approval/rejection must be a
      single conditional pending→decided transition.
- [x] Ensure restore and purge cannot both win. Add tests for concurrent
      restore/purge, two restore reviewers, and a second purge worker.
- [x] Fix, and cover with tests, the missing-heartbeat/failure path for the
      hold-expiry job. Make expiry and capacity release a single recoverable
      transition, with a lock and item-failure accounting.
- [x] Include soft-deleted/secret tours in booking cascade collection while
      still filtering by `deletedAt`; test attraction deletion with normal and
      secret tours.
- [x] Change review uniqueness to apply only to active reviews (`deletedAt:
      null`) through a reviewed index migration. Handle the restore-conflict
      case explicitly instead of returning a raw duplicate-key error.

### DATA-2 — Boundary checks, exports, idempotency, and pagination

Status: **Implemented** — see [DATA_2_IMPLEMENTATION.md](./DATA_2_IMPLEMENTATION.md).

- [x] Reject booking departure dates before today in the product's explicit
      timezone; add boundary tests around midnight and DST.
- [x] Give export workers a per-job lease and stale-claim recovery; reclaim
      `processing` jobs after a crash and avoid orphaned GridFS files. Do not
      hide file-deletion errors or clear the reference when deletion failed.
- [x] Tie the idempotency completion record to the domain transaction, or add a
      domain-level dedupe key for every retryable create/resend operation.
      Preserve enough state to distinguish an in-progress request from a safe
      retry; do not silently ignore completion-save failures.
- [x] Make changing subscription state a POST/confirmation flow with a
      short-lived, single-use token rather than a permanent-token GET.
- [x] Standardize the ledger export date interval to half-open `[from, to)`,
      add `from < to` validation, and add a deterministic `_id` tie-breaker to
      all offset-paginated sorts.
- [x] Add boundary tests for each item and a migration test for the new indexes.

**Exit:** retention cannot delete a restored resource; cascade and uniqueness
rules hold for soft-deleted data; date and export boundaries are consistent
across API, jobs, and reports.

## 8. Phase 4 — production operations

### OPS-1 — Production topology, secrets, and release artifacts

Status: **Implemented** — see [OPS_1_IMPLEMENTATION.md](./OPS_1_IMPLEMENTATION.md).

- [x] Record one supported production topology in an ADR: a managed MongoDB
      replica set with authentication, TLS, high availability, and
      point-in-time recovery. Treat the bundled Compose MongoDB as
      local/test-only.
- [x] Remove the production Compose database override, or add a separate
      production profile that requires an explicitly supplied `MONGODB_URL` and
      fails if it is absent. Do not silently route production to the bundled,
      unauthenticated single node.
- [x] Remove `container_name` where it prevents scaling, pin runtime/base images
      by digest, and keep only one documented deployment path.
- [x] Source credentials from a managed secret store at runtime. Document and
      rehearse rotation for JWT, MFA, payments, SMTP, Cloudinary, and database
      credentials. Do not depend on `.env` files for production. Commit a
      reviewed production environment template only after it matches config
      validation.
- [x] Add a release workflow that promotes the scanned image digest and records
      its SBOM; require CI/security checks and review before deployment.

### OPS-2 — Scheduled workers, leases, and job accounting

Status: **Implemented** — see [OPS_2_IMPLEMENTATION.md](./OPS_2_IMPLEMENTATION.md).

- [x] Choose and deploy one scheduler/worker runtime. Include every required
      job: hold expiry, booking-notification scheduling, notification outbox,
      payment reconciliation, admin operations, exports, announcements,
      deletion reconciliation, purge, and the new integrity report.
- [x] Replace ad hoc locks with renewable leases or fencing tokens. A lease
      holder that loses its lease must not write. Add locking, heartbeats, and
      stale-claim recovery to hold expiry and every other worker that can write
      inventory, money, or media.
- [x] Record per-run counts: claimed, succeeded, failed, retrying, dead-lettered,
      and stale. A run with item failures must not publish a clean success.
      Expose backlog/dead-letter gauges and alerts.
- [x] Fix webhook processing acknowledgement: a duplicate during active
      processing must not be acknowledged as complete unless the original
      outcome is durably recorded. Add a stale-processing reclaim/sweeper.
- [x] Add worker-run tests covering kill mid-run, lease expiry, stale recovery,
      and partial item failures.

### OPS-3 — Runtime observability and alerting

Status: **Implemented** — see [OPS_3_IMPLEMENTATION.md](./OPS_3_IMPLEMENTATION.md).

- [x] Enable metrics, tracing, and error reporting for the production service.
      Configure the collector and Sentry DSN, set a release identifier, and
      verify delivery in staging.
- [x] Make database readiness measured on scrape or by an independent probe,
      not only when a user happens to call `/ready`. Keep liveness on `/health`;
      provision a separate readiness probe for traffic admission and alerts.
- [x] Add alerts for every job heartbeat, dead-letter/backlog growth, payment
      unknown states, reconciliation exceptions, webhook failures, and
      outbound-email failure. Route them to an on-call destination.
- [x] Add explicit server request/header timeouts and proxy/body-size limits,
      and set container log rotation so logs cannot fill the host.
- [x] Verify that request IDs appear on request-correlated logs and that
      sensitive query/path values remain redacted. Correct the current
      documentation overclaim rather than relying on it.

### OPS-4 — Backup, point-in-time recovery, and restore rehearsal

Status: **Automation and local synthetic rehearsal implemented; production PITR enablement and real-backup staging rehearsal pending** — see [OPS_4_IMPLEMENTATION.md](./OPS_4_IMPLEMENTATION.md).

- [x] Automate encrypted backups or enable managed continuous backup/PITR.
      Define retention, restore objective (RPO), recovery time objective (RTO),
      owner, and a backup-failure alert.
- [x] Store backups separately from the primary database account and restrict
      who can restore them. Include the application's required collections and
      verify indexes/constraints after restore.
- [ ] Enable continuous backup/PITR for the production replica set and test
      restore to a new database, not only collection counts. Verify the app
      boots, indexes build, `/ready` is green, and a representative read/write
      succeeds.
- [ ] Run a restore rehearsal from a real production-like backup before launch
      and attach the elapsed time and data-loss window.

### OPS-5 — Supply-chain and deployment automation

Status: **Implemented (repository automation and live branch ruleset); the first real platform deployment/rollback remains an operator gate** — see [OPS_5_IMPLEMENTATION.md](./OPS_5_IMPLEMENTATION.md).

- [x] Pin GitHub Actions to reviewed immutable revisions where practical,
      enable branch protection, and require the lint/test/audit/image/security
      checks for production promotion.
- [x] Add Docker ecosystem updates to Dependabot and a scheduled image/trivy
      scan so new base-image CVEs reopen the gate.
- [x] Make deployment and rollback repeatable: deploy a previously built image
      digest, publish an immutable version/release tag, and record the rollback
      command in the runbook.

## 9. Phase 5 — validation, documentation, and launch decision

### VAL-1 — Staging end-to-end validation

Status: **Validation kit and local synthetic rehearsal implemented; real staging evidence pending** — see [VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md). The checkboxes remain partial until a staging operator attaches evidence for all 34 matrix checks.

Run against a staging deployment with test-mode provider credentials and the
real deployed network/proxy configuration:

- [~] Auth: register, verify, login, refresh rotation, logout, session revoke,
      password reset, MFA enroll/verify/recovery/disable, email change
      cancellation and completion.
- [~] Data: one read, protected create/update, upload, soft delete + restore,
      retention worker, and one rejected cross-user access.
- [~] Stripe: payment success/failure/cancel, timeout then retry, webhook
      duplicate/out-of-order, partial/full refund, dispute, payout, and
      reconciliation.
- [~] Paynow: web checkout, mobile money, poll, webhook failure, manual refund
      completion, and reconciliation.
- [~] Messaging: SMTP delivery, reminder scheduler, review request, preference
      opt-out, unsubscribe, and SMS/WhatsApp only if explicitly enabled and
      provider templates are approved.
- [~] Operations: scheduler heartbeat for every job, forced stale-lock recovery,
      alert firing, metrics/trace/Sentry delivery, and restore from backup.

### VAL-2 — Load, failure, rollback, and restore evidence

- [ ] Run the load test at 2× the agreed launch peak; record p95, error rate,
      throughput, database saturation, and queue backlog. Compare with the SLOs
      in the monitoring documentation.
- [ ] Inject provider 5xx/timeout, database failover, worker kill, and duplicate
      webhook delivery under load. Verify no money/inventory invariant breaks.
- [ ] Rehearse deploy, rollback to the previous image, rollback of the latest
      index/data migration, and restoration of service after a backup. Attach
      timestamps and results.

### VAL-3 — Documentation refresh and go/no-go

- [x] Update [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) to reflect
      what is implemented, what changed in this plan, and the evidence for each
      checked item. Remove stale entries and link every completed PR. Done in
      Bundle D (2027-01-01): security review, migrations, template/config
      single source, current P0/P2/P3 status, recent merged PR links, and
      Bundle D progress evidence.
- [x] Bring the production environment template and configuration documentation
      into one reviewed source of truth; ensure no production `.env` is needed.
      Done in Bundle D (2027-01-01): `.env.example` (local) and
      `deploy/production.env.example` (production) are the only templates, the
      stale `.env.production.example` was removed, production ignores repository
      `.env` and uses secret-store injection/`SECRETS_DIR`, and the
      `docsConfiguration`/`productionTemplate` tests guard schema and template
      drift.
- [ ] Record the final go/no-go decision with the date, attendees, remaining
      waivers (if any), evidence links, and rollback owner. A waiver cannot
      cover a known money-integrity or privilege-escalation defect.

## 10. Definition of done for each work package

- [ ] A failing baseline regression reproduces the defect.
- [ ] The fix is limited to the stated invariant; no unrelated cleanup is bundled.
- [ ] Unit/integration/concurrency tests cover success, denial, replay, partial
      failure, and recovery as applicable.
- [ ] State/audit records and any new metrics are emitted, with sensitive data
      excluded.
- [ ] Schema/index changes have a migration, dry-run output, backup step, and
      rollback note.
- [ ] OpenAPI/API docs and operational runbooks are updated in the same PR.
- [ ] Relevant checks pass: tests, lint, production audit, generated artifact
      drift, and container validation where applicable.
- [ ] The PR links the assessment finding, the test that proves the fix, and
      any deployment order dependency.

## 11. Immediate next actions

1. Record the operational no-live-payments freeze in the release tracker and
   assign owners for `BASE-1`, `FIN-1`, `AUTH-1`, and `OPS-1`. These are
   release-owner actions; they are not enforced by the Phase 0 code changes.
2. Convert the concurrent booking-cancel, gift-card-redemption, and credit-note
   probes into permanent regression tests.
3. Use the implemented replica-set and interleaving harness for every
   transactional fix.
4. Start `FIN-1` and `AUTH-1` first; they are independently shippable and remove
   the highest-impact confirmed defects.
5. Schedule the staging provider/restore/load work only after Gates 1–3; do not
   use a successful unit suite as evidence that these gates are met.

## 12. Implementation log

### 2026-12-24 — Phase 0 (`BASE-1`) code foundations

Detailed implementation notes and local verification results are in
[PHASE_0_IMPLEMENTATION.md](./PHASE_0_IMPLEMENTATION.md).

Implemented:

- Jest sets `DOTENV_CONFIG_PATH` to an empty fixture, forces `NODE_ENV=test`,
  and the config loader honours the path with quiet dotenv output. The existing
  `_test` database-name and `NODE_ENV=test` guards remain.
- The CI job starts `mongo:7` as an `rs0` replica set with an explicit container
  command, then initiates and waits for primary. CI URLs include
  `replicaSet=rs0`; the Compose test overlay already used the base replica set.
- Added a transaction harness and integration test that connects to a replica
  set, commits two documents, and verifies a second multi-document transaction
  rolls back completely. This test intentionally fails on standalone MongoDB.
- Added deterministic test controls for barriers, deferred gates, provider
  timeout-before-accept, provider-success-then-lost-response, concurrent
  duplicate delivery, and a fresh-process worker runner for restart recovery.
- Updated `.env.example`, README, CONTRIBUTING, configuration, and operations
  documentation for the replica-set test URL and `.env` isolation.
- No API response shape, authorization behavior, or runtime business rule was
  changed.

Still release-owner actions: record the payment freeze, assign issue owners, and
keep live credentials out of service until Gate 1. Phase 1 (`FIN-*`) remains the
next implementation gate.

### 2026-12-24 — FIN-1 atomic booking lifecycle and inventory

Detailed implementation notes and verification results are in
[FIN_1_IMPLEMENTATION.md](./FIN_1_IMPLEMENTATION.md).

Implemented the transition table, conditional lifecycle claims, transactional
booking creation/cancellation/hold expiry, exactly-once capacity release,
payment-success booking recomputation without whole-document saves, race
regression tests, and the `bookings:check-capacity` invariant report. The one
partial item is transaction coverage for cross-domain ledger/refund/audit
follow-up effects, which remains with FIN-2 through FIN-5 as noted above.

### 2026-12-24 — FIN-2 refund caps, invoices, and credit notes

Detailed implementation notes and verification results are in
[FIN_2_IMPLEMENTATION.md](./FIN_2_IMPLEMENTATION.md).

Implemented payment-level refund reservations, a booking-level shared policy
allocation, atomic refund completion/failure transitions, manual-completion
evidence requirements, full booking payment/refund status recomputation,
refund-linked automatic credit notes, and invoice net-paid refreshes. Added the
idempotent `yarn migrate:refunds` backfill for existing pending/succeeded refunds.

### 2026-12-24 — FIN-3 uncertain provider outcomes, disputes, and late success

Detailed implementation notes and verification results are in
[FIN_3_IMPLEMENTATION.md](./FIN_3_IMPLEMENTATION.md).

Implemented `requires_reconciliation` payment/refund states and persisted
provider idempotency keys, retryable request-idempotency records, same-attempt
payment/refund retries through reconciliation, failed/cancelled/unknown
lookback, automatic excess refunds on late success, idempotent Stripe dispute
accounting and booking payout holds, provider-refund-ID partial refund
processing, and partial transfer reversals.

### 2026-12-24 — FIN-4 gift-card, payout, and reversal invariants

Detailed implementation notes and verification results are in
[FIN_4_IMPLEMENTATION.md](./FIN_4_IMPLEMENTATION.md).

Implemented transactional, version-guarded gift-card redemption and cancellation
credit restoration; a domain redemption operation key; atomic payout reservation
and settlement re-checks using an expanded availability calculation; removal of
the providerAccountId bypass; and transactional, cap-reserving gift-card
reversals. Credit-note and invoice-void races were already conditional from
FIN-2 and now have overflow and interleaving regression coverage.

### 2026-12-24 — FIN-5 financial invariants, reconciliation, and closure checks

Detailed implementation notes and verification results are in
[FIN_5_IMPLEMENTATION.md](./FIN_5_IMPLEMENTATION.md).

Added the read-only financial-integrity report and admin/CLI entry points,
ledger-key-driven reconciliation across payment/refund/payout and gift-card
artifacts, provider-fee ledger posting, durable per-run item and stale-work
counts on financial job heartbeats, and synthetic regression coverage. The
legacy net operating cash definition now includes posted provider fees. The
restored-staging snapshot and high-concurrency release validation remains an
operational gate.

### 2026-12-24 — AUTH-1 remove custom-role escalation

Detailed implementation notes and verification results are in
[AUTH_1_IMPLEMENTATION.md](./AUTH_1_IMPLEMENTATION.md).

Role grant/manage checks now compare the full effective union of granular
permissions and legacy route rights instead of ignoring legacy rights. User role
changes, user creation with a role, and custom-role create/update use the same
rights resolver. `user.role_changed` audit events record effective before/after
snapshots including both catalogues. The built-in `admin` role is now the full
superset of both catalogues so it remains able to manage every role under the
subset rule.

### 2026-12-24 — AUTH-2 atomic session rotation and revocation

Detailed implementation notes and verification results are in
[AUTH_2_IMPLEMENTATION.md](./AUTH_2_IMPLEMENTATION.md).

Refresh now atomically claims the existing session row using the presented
token plus user/type/expiry/blacklist predicates and never upserts. Sessions are
created only at login/MFA completion. A bounded hashed rotation history plus
`JWT_REFRESH_ROTATION_GRACE_SECONDS` separates simultaneous-refresh losers from
post-grace reuse; reuse revokes only the affected session family. Added races
against logout and admin revocation, concurrent refresh, reuse, and access-token
session-linkage coverage.

### 2026-12-24 — AUTH-3 verified email-change flow

Detailed implementation notes and verification results are in
[AUTH_3_IMPLEMENTATION.md](./AUTH_3_IMPLEMENTATION.md).

Added pending-email fields, password/MFA re-authenticated email-change requests,
new-mailbox verification plus old-address notice emails, atomic confirmation
that expires old tokens and revokes other sessions, cancellation/status
endpoints, and an audited admin request path. Removed direct email writes from
the legacy user PATCH and documented the ratified unverified-login rule while
blocking password-reset delivery to unverified addresses.

### 2026-12-24 — AUTH-4 account-abuse controls, admin MFA, and credential hardening

Detailed implementation notes and verification results are in
[AUTH_4_IMPLEMENTATION.md](./AUTH_4_IMPLEMENTATION.md).

Added a shared MongoDB rate-limit store, persistent account+IP exponential
backoff for login/MFA/forgot-password/verification resend, outbound auth email
outbox processing through the notification worker, versioned MFA keyring and
rotation script, production admin MFA default, bcrypt cost/72-byte boundary and
dummy compare for unknown accounts, plus one lock-based last-role-manager guard
across role changes, deactivation, soft deletion and custom-role updates.

### 2026-12-24 — DATA-1 soft-delete, purge, and restore safety

Detailed implementation notes and verification results are in
[DATA_1_IMPLEMENTATION.md](./DATA_1_IMPLEMENTATION.md).

Added a lease-based atomic purge claim for the whole deletion batch with a
post-claim pending-restore recheck and claim-fenced hard deletes; transactional,
conditionally decided restore approval/rejection with purge-claim and active
review conflict fencing; active-only review uniqueness with a reviewed index
migration; secret-tour coverage in the delete/reconcile cascade; and a locked
hold-expiry job with transactional expiry/capacity release and item-failure
heartbeat accounting.

### 2026-12-24 — DATA-2 boundary checks, exports, idempotency, and pagination

Detailed implementation notes and verification results are in
[DATA_2_IMPLEMENTATION.md](./DATA_2_IMPLEMENTATION.md).

Added product-timezone departure validation, lease-based export workers with
stale-claim recovery and non-silent GridFS cleanup, hardened idempotency state
and completion persistence with actor-scoped domain keys for core create/resend
operations, short-lived single-use unsubscribe confirmation tokens, half-open
ledger export ranges with `from < to` validation, and `_id` tie-breakers for all
offset-paginated sorts plus index and boundary tests.

### 2026-12-25 — OPS-1 production topology, secrets, and release artifacts

Detailed implementation notes and verification results are in
[OPS_1_IMPLEMENTATION.md](./OPS_1_IMPLEMENTATION.md).

Recorded the single managed-MongoDB/container topology in ADR 0001; removed the
bundled database from production Compose and made an explicit managed
`MONGODB_URL` mandatory; removed `container_name`; pinned Node and MongoDB images
by digest; added production-only secret-store file loading, a validated reviewed
production environment template, a six-class credential rotation runbook and
config rehearsal; and added a gated release workflow that promotes the scanned
image digest with its SBOM and manifest.

### 2026-12-25 — OPS-2 scheduled workers, leases, and job accounting

Detailed implementation notes and verification results are in
[OPS_2_IMPLEMENTATION.md](./OPS_2_IMPLEMENTATION.md).

Added the single scheduled worker runtime and schedule registry, renewable
fenced MongoDB leases with global write protection, per-run claimed/succeeded/
retrying/dead-lettered/stale accounting, stale recovery for workers and webhook
processing, backlog/dead-letter gauges with alerts, and worker-run tests for
kill/expiry/recovery and partial failures.

### 2026-12-25 — OPS-3 runtime observability and alerting

Detailed implementation notes and verification results are in
[OPS_3_IMPLEMENTATION.md](./OPS_3_IMPLEMENTATION.md).

Enabled reviewed production telemetry configuration and release metadata,
measured database readiness on scrape with a separate readiness probe contract,
added operational payment/reconciliation/webhook/email gauges and alert rules
with on-call Alertmanager routing, applied explicit HTTP server and body limits,
bounded container log rotation, and added async request-ID log context and
sensitive query/path redaction with tests.

### 2026-12-25 — OPS-4 backup, point-in-time recovery, and restore rehearsal

Detailed implementation notes, policy, and local rehearsal evidence are in
[OPS_4_IMPLEMENTATION.md](./OPS_4_IMPLEMENTATION.md).

Added the backup policy/RPO/RTO/owner/retention, encrypted offsite archive runner
with checksums/manifests/heartbeat and backup-failure alerts, disposable
`_restore_drill` safety guards, index/app readiness/read-write restore
verification, and a successful local synthetic encrypted-backup rehearsal
(11,710 ms restore, 20 s archive-age/data-loss window, 341 indexes rebuilt).
Production managed continuous backup/PITR enablement and the real-backup
staging rehearsal remain operator gates.

### 2026-12-25 — OPS-5 supply-chain and deployment automation

The repository's `Protect main` ruleset is active with required `test`,
`build-scan`, and both CodeQL language-analysis checks (and no bypass actors);
workflow Actions are pinned to reviewed full commit SHAs; Dependabot covers
Docker base images; Container Security runs daily and the Release workflow
re-scans the candidate digest for newly disclosed critical CVEs before
promotion. A manual Deploy workflow verifies a published immutable release,
invokes the platform deploy hook, checks `/health` and `/ready`, and records
the previous-release rollback command in the release manifest/notes. Details
are in [OPS_5_IMPLEMENTATION.md](./OPS_5_IMPLEMENTATION.md). The first real
platform deploy/rollback remains an operator gate because deploy webhook/URL
secrets are not available here.

### 2026-12-25 — VAL-1 staging validation kit and local synthetic rehearsal

Added a reviewed 34-check / 6-group staging acceptance matrix, a guarded live
staging probe (health, readiness, headers, public read, metrics, all 12 job
heartbeats, optional Alertmanager), a manual staging GitHub Actions entrypoint,
and an evidence-template/validator that refuses incomplete or non-staging
claims. Local probe rehearsal passed 7 checks with 2 intentionally skipped
(HTTPS redirect and Alertmanager unavailable locally); all 12 local scheduler
heartbeats were healthy. See [VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md)
and [val1-local-probe-result.json](./val1-local-probe-result.json). The real
staging run with test-mode provider credentials, real proxy/network,
collector/DSN, and production-like backup is still required.

### 2027-01-01 — VAL-3 documentation refresh and docs/ops completion (PR #106)

Completed the repository-level security review of authentication, uploads,
CORS, and proxy configuration in
[SECURITY_REVIEW.md](./SECURITY_REVIEW.md), including the F-1 webhook
sanitization hardening fix. Added the tracked schema-migrations framework and
expand/contract schema-change runbook, removed the stale
`.env.production.example` template in favour of the canonical
`deploy/production.env.example`, and added schema/template/config-doc drift
tests. Reconciled [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) with
current evidence and merged PR links. The final go/no-go decision and the
operator evidence items remain open.

### 2027-01-01 — Bundle E privacy controls (PR #107)

Implemented granular consent records with policy version/history and
notification/unsubscribe synchronization; self-service DSAR access exports; an
admin-reviewed erasure workflow with immediate anonymization/purge and
documented financial/audit retention exceptions; configurable privacy request
due/retention windows; and the consent backfill migration. The processing
inventory, consent model, DSAR procedure, retention schedule, breach response,
and CDPA compliance mapping are in [PRIVACY.md](./PRIVACY.md). Seven privacy
integration tests and the full Jest suite (144 suites, 944 tests) pass.
Legal/DPO review, controller registration, processor agreements, the public
privacy notice, and the breach contact/register remain operator or counsel
actions.
