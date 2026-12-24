# DATA-1 implementation notes

Date: 2026-12-24

This change implements `DATA-1` (soft-delete, purge, and restore safety) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Atomic purge claim and restore fencing

Soft-deletable documents now carry private `purgeClaimToken`, `purgeClaimedAt`,
and `purgeClaimExpiresAt` fields. `purgeResource`:

1. rejects records whose retention window has not elapsed or that have a pending
   restore request;
2. atomically claims the root and every document in its deletion batch with a
   random claim token and 15-minute lease (`updateMany` with `deletedAt != null`,
   `purgedAt == null`, and no active claim);
3. re-checks pending restore requests **after** the claim and releases the claim
   on conflict;
4. conditions every hard delete and user anonymization on the same claim token,
   `deletedAt != null`, and `purgedAt == null`.

A second purge worker receives `409 PURGE_CLAIM_CONFLICT` while a live claim is
held. If a purge loses its claim (lease expiry, restore, or concurrent change)
it releases only its own claim and records `PURGE_CLAIM_LOST`; it cannot delete a
record that was restored. Restore updates reject active purge claims and include
the same predicate in their conditional update, so restore and purge cannot both
win. Requesting a restore while a purge claim is active returns
`409 PURGE_IN_PROGRESS`.

## Conditional restore decisions

`decideRestore` now runs the pending→approved/rejected transition and whole-batch
restore in one MongoDB transaction. The request update is a single
`findOneAndUpdate({ _id, status: 'pending', requestedBy: { $ne: actor.id } })`, so
two reviewers race to exactly one success; the loser receives `409`. If the
restore fails (missing active parent, purge claim, review conflict), the
transaction rolls the decision and all document/audit writes back. Approval audits
and rating-cache updates participate in the transaction. Cancellation is also a
conditional pending transition.

## Active-only review uniqueness

Review unique indexes are now named `review_user_tour_active_unique` and
`review_user_attraction_active_unique` with partial filters containing
`deletedAt: null`; a user may review the same target again after soft-deleting the
previous review. `scripts/migrate-indexes.js`:

- treats only active reviews when checking for duplicate conflicts;
- creates the new active-only indexes **before** dropping the legacy
  `user_1_tour_1` / `user_1_attraction_1` indexes;
- supports `--dry-run` to report what would be created/dropped without writing;
- returns the planned/applied changes from its exported helper functions.

The restore preflight only treats active duplicate reviews as conflicts. A direct
restore or batch restore that would collide with an active review returns an
explicit `409 REVIEW_RESTORE_CONFLICT` instead of leaking a MongoDB `E11000`
error, and the request stays pending after transaction rollback.

## Cascade collection and reconciliation

Active secret tours are now included in the delete cascade for attractions and
destinations by reading with `includeDeleted: true` (which bypasses the
`secretTour` visibility hook) while explicitly re-applying `deletedAt: null`.
Already soft-deleted tours remain in their original deletion batch. The
`reconcile-soft-deletes` script uses the same secret-tour filter for orphaned
active tours.

## Hold-expiry job

`bookingService.expireHoldsDetailed` returns item stats
(`checked`, `expired`, `succeeded`, `failed`, `stale`) while the existing
`expireHolds` return value remains the expired count. For each candidate the
booking status/hold/capacity marker, departure-capacity release and gift-card
credit return are one transaction; a failure rolls back so the booking remains
pending and retryable. Post-commit cleanup failures are logged and counted as
failed items.

The new `bookingHoldExpiry.service.js` wraps the pass in the shared
`expire-booking-holds` lock, records `recordJobRun` counts on the
`expire-booking-holds` heartbeat, and records a failed heartbeat when the job
throws before propagating. The script exits non-zero when any item failed.
`expire-booking-holds` is now a registered schedule (60-second cadence) in the
admin jobs view.

## Tests

Added:

- `tests/integration/dataLifecycleSafety.test.js` — second purge worker, post-claim
  pending-restore recheck, restore/purge claim race, two concurrent restore
  reviewers, explicit restore conflict, attraction deletion with normal and secret
  tours, locked hold-expiry run, failed expiry recovery/heartbeat, and unexpected
  job error heartbeat.
- `tests/integration/reviewIndexMigration.test.js` — dry-run verification, legacy
  index drop, active-only index options, new-review-after-delete, and active
  duplicate prevention.

Updated job schedule summary expectations for the new `expire-booking-holds`
schedule.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 102 suites / 736 tests passed |
| `scripts/migrate-indexes.js --dry-run` | Passed on isolated test DB |
| `scripts/migrate-indexes.js` | Passed on isolated test DB |
| `scripts/expire-booking-holds.js` | Passed; heartbeat summary emitted |
| Prettier and `git diff --check` | Passed |

## Deployment order

Run `NODE_ENV=production yarn migrate:indexes --dry-run`, review the planned
review-index drop/create list, then run `NODE_ENV=production yarn
migrate:indexes`. The new active-only indexes are built before the legacy indexes
are dropped so uniqueness never has an unprotected window. No data backfill is
required. Rollback note: do not recreate the old all-document unique indexes
without first resolving any pair where an active review coexists with a
soft-deleted review; that state is now valid and would violate the old index.

No new environment variables were added. The hold-expiry job continues to use
`scripts/expire-booking-holds.js`; it now writes the `expire-booking-holds`
heartbeat and should be scheduled every minute.
