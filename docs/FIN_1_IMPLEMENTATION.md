# FIN-1 implementation notes

Date: 2026-12-24

This change implements `FIN-1` (atomic booking lifecycle and inventory) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).
It fixes the reproduced concurrent-cancellation defect where a departure with
capacity 4 could end with `remaining: 7` for a 3-seat booking.

The overall production launch verdict remains **no-go**; `FIN-2` through
`FIN-5`, identity fixes, and operational gates are still required.

## What changed

### 1. One booking transition table

`src/config/bookingState.js` now defines the allowed transitions and their
existing actors:

- `pending -> confirmed` (admin confirmation or payment success)
- `pending -> cancelled` (owner/admin cancellation or hold expiry)
- `confirmed -> completed` (admin)
- `confirmed -> cancelled` (owner/admin)
- `confirmed -> no-show` (admin)
- `completed`, `cancelled`, and `no-show` are terminal

The booking service uses this table when it claims transitions. Existing route
authorization remains in place; this change does not coarsen or widen access.

### 2. Atomic lifecycle claims and exactly-once capacity release

- Cancellation re-reads the booking inside a MongoDB transaction, claims
  `pending|confirmed -> cancelled` with a conditional `findOneAndUpdate`, and
  releases the party's places in the same transaction.
- Hold expiry claims `pending -> cancelled` in a transaction, records the release
  marker, and returns capacity in the same transaction. It also checks for a
  settled `Payment` record so a provider payment that has been recorded as
  succeeded cannot be cancelled merely because the denormalized booking field is
  still catching up.
- Booking creation reserves capacity and creates the pending booking in one
  transaction. If a later creation step fails, a compensating transaction removes
  the draft booking and returns its places only while `capacityReleasedAt` is
  still unset.
- `Booking.capacityReleasedAt` is set in the same claim that changes the status
  to `cancelled`. A departure update is guarded so `remaining` can never be
  incremented above `capacity`.
- Confirmation, completion, and no-show are single conditional updates on the
  current status. A lost race returns `BOOKING_INVALID_TRANSITION` (or an
  idempotent already-confirmed result for confirmation) instead of overwriting
  the winner.

New existing booking documents need no backfill: the new field defaults to
`null`, which also matches documents where the field is absent. The first
cancellation/expiry claims the marker before returning capacity.

### 3. Payment success no longer writes back a stale booking document

`payment.service.js` now derives payment totals from stored `Payment` rows on
every attempt and applies a conditional update against the current booking
status. If another lifecycle transition wins, it re-reads the booking and
recomputes the update:

- pending booking plus successful payment confirms the booking;
- already confirmed/completed bookings receive the new totals without changing
  terminal lifecycle state;
- cancelled/no-show bookings remain cancelled and enter the late-payment refund
  path;
- whole-document `booking.save()` calls in the payment/booking paths were
  removed.

Payment creation also updates the booking conditionally. If cancellation wins
while the provider is creating the intent, the local payment is cancelled
(and the provider cancel is attempted) instead of resurrecting the booking.

### 4. Booking capacity invariant

`bookingService.checkCapacityInvariants()` reconstructs the places held by
bookings in capacity-holding states (`pending`, `confirmed`, `completed`,
`no-show`) and compares each departure's actual `remaining` with
`capacity - reserved`. It returns the mismatches rather than silently repairing
them.

Run it with:

```bash
NODE_ENV=production yarn bookings:check-capacity
```

The script prints the report and exits non-zero when a mismatch exists. It is
also listed in the operations maintenance table.

## Regression tests

`tests/integration/bookingLifecycleConcurrency.test.js` uses the Phase 0 gate
helpers to pause two claims and release them together. It covers:

- concurrent `cancel/cancel` (exactly one winner and no double release);
- concurrent `cancel/confirm`;
- concurrent `cancel/complete`;
- concurrent cancel and payment success (including late-payment handling);
- payment success racing hold expiry (expiry must not cancel a settled payment);
- a booking-create failure rolling back the reserved places;
- capacity-invariant drift detection.

The unit test in `tests/unit/config/bookingState.test.js` keeps the transition
table complete and terminal states closed.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 92 suites / 637 tests passed |
| New FIN-1 concurrency test file | 7 tests passed |
| `yarn audit:prod` | No production critical/high advisories |

## Remaining scope

This work package makes the booking state and inventory claims atomic. It does
not replace `FIN-2` refund-cap/credit-note invariants, `FIN-3` provider outcome
handling, `FIN-4` gift-card/payout invariants, or `FIN-5` ledger-wide
reconciliation. Provider calls and non-critical follow-up effects (audit,
notifications, promo/schedule cleanup) deliberately remain post-commit
operations; payment, refund, and gift-card side effects will be tightened by
those later work packages.
