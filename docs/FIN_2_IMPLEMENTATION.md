# FIN-2 implementation notes

Date: 2026-12-24

This change implements `FIN-2` (refund caps, invoices, and credit notes) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).
It fixes the reproduced lost-update and over-refund paths where concurrent
refunds could pass the same cap, credit notes could overwrite `creditedMinor`,
and a fully refunded invoice still displayed as paid.

The overall production launch verdict remains **no-go**; `FIN-3` through
`FIN-5`, identity fixes, and operational gates are still required.

## What changed

### 1. Refund reservations and one booking-level policy allocation

- `Payment.reservedRefundMinor` tracks money reserved by pending refunds. New
  refund creation atomically reserves only against
  `received - refunded - reserved`.
- `Booking.refundAllocatedMinor` tracks pending plus succeeded refunds across
  **all** payments for the booking. For a cancelled booking, operator and
  cancellation refunds share the snapshotted `Booking.refundAmountMinor` cap;
  an explicit `overridePolicy` remains an audited goodwill path.
- `createRefundForPayment()` creates the pending refund inside the reservation
  transaction. Refund failure releases its payment reservation and removes it
  from the booking allocation. Completion moves reserved funds into
  `Payment.refundedAmountMinor`.
- Cancellation refunds no longer pass `overridePolicy: true`; they use the same
  shared cap as operator-created refunds.

### 2. Conditional completion and manual-evidence rules

- Refund completion is an atomic transaction that claims a pending refund (or a
  failed refund only with a verified provider outcome), updates the payment
  totals, recomputes the booking summary, and updates the invoice.
- Manual completion is limited to pending manual/Paynow refunds and requires a
  non-empty `evidenceReference`, stored on the refund and returned by the API.
- `POST /v1/refunds/:refundId/complete` now requires:

  ```json
  { "evidenceReference": "BANK-REF-123" }
  ```

- A failed refund cannot be completed through the manual route. A verified
  provider success can still resolve a previously failed attempt if the payment
  total permits (the guarded fallback also covers legacy refunds without a
  reservation).

### 3. Booking summaries are derived from all payments and refunds

`refreshBookingRefundState()` aggregates every payment and refund for the
booking and sets:

- `paymentStatus`: `refunded` only when succeeded refunds cover all received
  money; otherwise `partially_refunded` when any succeeded refund exists, or the
  normal paid/deposit/payment-due state when none does;
- `refundStatus`: `pending`, `refunded`, `failed`, or `none` based on pending and
  succeeded refunds and the cancellation target, so a completed partial policy
  refund no longer remains `pending`;
- `refundAllocatedMinor`: pending plus succeeded refund total.

This prevents a fully refunded one of two payments from marking the whole booking
refunded.

### 4. Invoices and automatic refund credit notes

- Completed refunds issue one refund-linked `CreditNote` per refund up to the
  invoice's remaining uncredited total. `CreditNote.refund` is unique when set,
  and `CreditNote.source` distinguishes `manual` from `refund`.
- Invoice `amountPaidMinor` is now net of succeeded refunds. `creditedMinor`
  includes the automatic refund credit, and `balanceMinor`/status are recomputed
  in the same transaction.
- A fully refunded invoice reports `status: "credited"`, not `paid`; a partially
  credited invoice reports `partially_credited`.
- `issueCreditNote()` now atomically increments `creditedMinor` with an
  uncredited-total guard; concurrent valid credit notes accumulate instead of
  lost-update overwriting. `voidInvoice()` uses a guarded conditional claim.
- `refreshForBooking()` recomputes from net payments and succeeded refunds and
  runs in a transaction.

### 5. Migration and API artifacts

- Added `yarn migrate:refunds`
  (`scripts/backfill-refund-allocations.js`) to rebuild
  `Payment.reservedRefundMinor` and `Booking.refundAllocatedMinor` from the
  existing `refunds` collection. It is idempotent and reports rebuilt counts.
  Run it once before enabling FIN-2 code on a database containing pending or
  succeeded refunds created by an older version.
- Updated OpenAPI/SDK schemas and API/operations/architecture docs.

## Regression tests

`tests/integration/refundInvariants.test.js` uses deterministic update gates for:

- two concurrent 15,000 refunds against a 20,000 payment (one reservation only);
- pending refunds reducing available funds and completion refreshing booking and
  invoice totals;
- one booking-level policy cap shared by two payments, including a pending and a
  completed refund;
- a completed 50% policy refund becoming `refundStatus: refunded` while the
  payment remains partially refunded;
- concurrent completion of two refunds with atomic invoice credits;
- refunding one of two payments without marking the whole booking refunded;
- manual-completion evidence and manual/Paynow restrictions, including verified
  late success on a failed refund;
- concurrent manual credit notes accumulating `creditedMinor` correctly.

`tests/integration/refundReservationMigration.test.js` verifies the backfill
rebuilds only pending payment reservations and pending+succeeded booking
allocations.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 94 suites / 647 tests passed |
| FIN-2 invariant tests | 9 passed |
| Migration test | Passed |
| `yarn audit:prod` | No production critical/high advisories |

## Remaining scope

This change does not implement `FIN-3` provider-unknown handling, chargeback
accounting for ordinary payments, or late-success reconciliation. Provider
timeouts that currently call `failRefund()` are still treated as definitive
failures; FIN-3 must change those to an unresolved state rather than releasing
the reservation. `FIN-4` still owns gift-card/payout invariants, and `FIN-5`
remains the cross-ledger reconciliation gate.
