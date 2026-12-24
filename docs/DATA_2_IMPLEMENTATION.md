# DATA-2 implementation notes

Date: 2026-12-24

This change implements `DATA-2` (boundary checks, exports, idempotency, and
pagination) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Booking departure timezone boundary

New `src/utils/productTime.js` defines the product timezone as `Africa/Harare`
and returns YYYY-MM-DD calendar keys via `Intl.DateTimeFormat` with an explicit
IANA timezone. It is independent of the process timezone and handles DST jumps.
`bookingService.createBooking` rejects a departure date before today's Harare
date with `400 DEPARTURE_IN_PAST`; the existing tour-start-date validation then
runs as before. Unit tests cover Harare midnight and the New York DST
transition; an integration test verifies yesterday is rejected and today is
accepted.

## Export worker leases and GridFS cleanup

`ExportJob` now stores `leaseOwner`, `leaseExpiresAt`, and `attempts`, with an
index on `{status, leaseExpiresAt, createdAt}`. `processQueued` claims a queued or
stale-processing job atomically and records a lease; a live lease is never
stolen. The worker renews its lease periodically while producing an export.
Completion, failure, and file-reference updates require the same lease owner, so
a worker after lease loss cannot overwrite the new attempt.

A reclaimed job deletes its previous GridFS file before starting a new attempt.
The current upload's `fileId` is persisted as soon as the upload opens, so a
crash leaves a recoverable reference. Deletion errors are not swallowed: they
are logged and surfaced; a failed/expired job with a surviving `fileId` retains
that reference and is retried by `cleanupExpired` after retention. A missing
GridFS object is treated as already clean only after an interrupted upload was
aborted; other delete errors propagate and block the status transition.

New config: `EXPORT_LEASE_SECONDS` (default 300).
`tests/integration/data2ExportWorker.test.js` covers stale-claim reclamation
with previous-file removal, live-lease protection, cleanup failure/retry, and a
failed export that keeps its file reference.

## Idempotency completion and domain keys

The shared idempotency middleware now:

- stores completed responses for every 2xx status, including `204`;
- never deletes a stale `processing` record and re-runs an unknown outcome;
- returns `409 IDEMPOTENCY_IN_PROGRESS` until the TTL unless an explicit
  5xx/408 marked the record `retryable`;
- restores the original response sender before writing, fixing double-saves;
- reports completion-persistence failures as
  `500 IDEMPOTENCY_COMPLETION_FAILED` instead of silently sending a success;
  the processing record remains in place so a retry cannot duplicate the write;
- exposes `req.idempotencyKey` and `req.idempotencyRecordId` for domain code.

Actor-scoped domain idempotency keys were added for high-impact retryable
creates/resends:

- `Booking`, `Review`, `Payment`, `Refund`, `Payout`, and `ExportJob` have
  `idempotencyKey` fields (stored as a SHA-256 digest of the supplied key) and
  partial unique indexes scoped to their actor (`user`, `requestedBy`, or
  `idempotencyActor`). Payment also persists `idempotencyActor` so an admin
  paying for another customer is scoped to the admin rather than the booking
  owner.
- Services look up the existing resource by that key before creating a new one
  and return it; duplicate-key races are converted to the existing resource
  result. The payment reconciliation path (`requires_reconciliation`) is not
  short-circuited so the documented provider retry reuses and resumes the same
  Payment.
- Notification template resend uses the idempotency key in its notification
  dedupe key, so a lost completion record cannot enqueue a second message.

New indexes are covered by `tests/integration/data2Indexes.test.js` and by the
existing `migrate-indexes` `model.createIndexes()` path.

## Single-use unsubscribe confirmation

`UnsubscribeToken` stores the signed token's ObjectId `jti`, user, scope,
`usedAt`, and a TTL `expiresAt`. `createUnsubscribeToken` now signs
`{uid, scope, v:2, exp, jti}`; legacy v1 tokens are rejected. The token lifetime
is `UNSUBSCRIBE_TOKEN_MINUTES` (default 60).

`GET /v1/notifications/unsubscribe?token=...` now only renders an HTML
confirmation page and never changes preferences. `POST /v1/notifications/unsubscribe`
with a form/JSON `token` consumes the token atomically (a second use is rejected
with `400 INVALID_UNSUBSCRIBE_TOKEN`) and updates the scoped preferences once.
Email links remain the same GET URLs, so users get a safe confirmation step.

## Ledger export boundaries and deterministic pagination

- Accounting exporters (`accounting.ledger`, `accounting.invoices`, and
  `accounting.credit-notes`) validate `from < to` and query the upper bound with
  `$lt` (half-open `[from, to)`). Invalid/equal/reversed ranges return
  `400 INVALID_EXPORT_FILTERS`.
- The shared pagination plugin appends `_id` in the same direction as the final
  sort criterion. Every direct `.skip()` listing sort was also given an `_id`
  tie-breaker, including admin audit, exports, webhooks, deletion batches,
  invoices, notifications, bulk operations, support, soft deletes, gift cards,
  templates, reconciliation, approvals, promotions, and announcements.
- `tests/integration/data2Boundaries.test.js` verifies the half-open ledger
  boundary and both paginator and direct-listing tie-breakers.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 107 suites / 754 tests passed |
| `scripts/migrate-indexes.js --dry-run` / apply | Passed on isolated test DB |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier and `git diff --check` | Passed |

## Deployment notes

Run `NODE_ENV=production yarn migrate:indexes --dry-run`, review the index list,
then run `NODE_ENV=production yarn migrate:indexes` once. New indexes cover export
leases, unsubscribe tokens, and actor-scoped idempotency keys. No data backfill
is needed.

Set `EXPORT_LEASE_SECONDS` if a smaller/larger per-job lease is required
(default 300 seconds); running export workers must use the same value because it
defines stale-claim eligibility. Set `UNSUBSCRIBE_TOKEN_MINUTES` only if the
default 60-minute confirmation lifetime is unsuitable. Existing unsubscribe
links older than the new expiry are invalid as intended.
