# FIN-3 implementation notes

Date: 2026-12-24

This change implements `FIN-3` (uncertain provider outcomes, disputes, and late
success) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).
It addresses timeouts that were recorded as definitive failures, request
idempotency records that were deleted after a 5xx, ignored disputes on ordinary
payments, cumulative handling of external partial refunds, and partial transfer
reversals being treated as full reversals.

The overall production launch verdict remains **no-go**; `FIN-4`, `FIN-5`,
identity fixes, and operational gates are still required.

## What changed

### 1. Explicit unknown outcomes and durable provider keys

- `Payment.status` and `Refund.status` now include `requires_reconciliation`.
- `Payment.providerIdempotencyKey` is persisted when a Stripe payment attempt is
  created. `Refund.providerIdempotencyKey` is persisted before the refund
  provider call. Stripe uses these stored keys (`payment-intent:<id>` and
  `refund:<id>`) instead of deriving new ones on retry.
- `isAmbiguousProviderError()` distinguishes unknown provider outcomes
  (timeout, connection loss, 408/429/5xx, Stripe connection/API errors, or an
  untrusted provider-client error) from definitive validation/configuration
  failures.
- An ambiguous payment initiation leaves the Payment `active` in
  `requires_reconciliation`; an ambiguous refund leaves the refund reserved in
  `requires_reconciliation`. Reservations and booking policy allocations are
  retained until reconciliation resolves them.

### 2. Retrying the same local attempt

- A retry of an ambiguous `POST /v1/payments` request reuses the active
  `requires_reconciliation` Payment when the provider and method match, and
  sends the same provider idempotency key. It never creates a second Payment for
  the same logical attempt.
- `POST /v1/payments/:id/sync` and `reconcile-payments` retrieve payments with a
  known provider id; an unknown Stripe payment without an id retries the original
  provider creation with the stored key and metadata.
- Reconciliation retries a Stripe refund by its stored provider key when it has
  no provider refund id, or retrieves it when it does. The same `Refund` record
  and reservation remain in place while unknown.
- Payment reconciliation now looks back at recent `failed` and `cancelled`
  payments with a provider id, all `requires_reconciliation` payments, and
  pending/unknown/failed Stripe refunds (the failed-refund window is seven days).

### 3. Request idempotency across 5xx/timeouts

- `IdempotencyKey.state` now has `retryable` in addition to `processing` and
  `completed`.
- A 5xx or 408 response is stored as `retryable` instead of deleting the key.
  The same user/key/request hash may retry and returns to `processing`; a
  different body still gets `409 IDEMPOTENCY_KEY_REUSED`. Definitive 4xx errors
  continue to release the key.
- Idempotent route chains place an explicit `idempotencyRequestLimiter`
  immediately before the idempotency middleware (the earlier `auth()` quota
  state is reused, so a request is not double-counted). This keeps the database
  access introduced by the idempotency middleware covered by route-level
  rate-limit analysis.

### 4. Late success and excess refunds

- A success after a failed/cancelled payment is still accepted and records the
  full provider receipt. For a non-cancelled booking, any amount above the
  booking amount due creates a `late_payment` refund for the excess; a repeated
  success cannot reserve a second refund after the first attempt.
- The existing cancelled/no-show late-payment path continues to create the
  refund-owed adjustment for the full receipt.

### 5. Stripe disputes on ordinary payments

- Added `PaymentDispute` (unique per Stripe dispute id) with open/won/lost/closed
  state, provider status, withdrawn/reinstated timestamps, and currency/amount.
- `charge.dispute.created` opens a dispute and sets
  `Booking.disputeHoldMinor` from all open disputes for the booking.
  `charge.dispute.funds_withdrawn` debits the ledger via a deduplicated
  adjustment; `charge.dispute.closed` with status `won` (or
  `charge.dispute.funds_reinstated`) credits it back. A lost dispute leaves the
  debit in place and clears the open-dispute hold.
- `createPayout` rejects payouts tied to a booking with an open dispute or a
  non-zero `disputeHoldMinor` with `409 PAYOUT_BLOCKED_BY_DISPUTE`.
- Ledger postings are idempotent by provider dispute id and safe under
  out-of-order webhook delivery; the ledger adjustment itself is transactional
  with the dispute/booking-hold update.

### 6. External partial refunds and partial transfer reversals

- `charge.refunded` now iterates each `refunds.data` item, using the provider
  refund id and its own amount. `refund.updated` / `charge.refund.updated` keep
  using the single refund's own amount. Cumulative `amount_refunded` is no
  longer converted into a synthetic delta.
- `Payout.reversedAmountMinor` and `status: "partially_reversed"` track partial
  Stripe transfer reversals. Each reversal event restores only the newly
  reversed portion through the ledger; the cumulative amount is monotonic, so
  replayed or out-of-order events cannot over-restore. `transfer.failed` still
  reverses the full payout.

### 7. Contract and docs

- OpenAPI and SDK types include the new statuses, `Payout.reversedAmountMinor`,
  and `Booking.disputeHoldMinor`; payment/refund/payout sections describe the
  unknown outcome and retry behavior.
- Operations guidance lists the new Stripe webhook events and reconciliation
  behavior. No data migration is required for these additive fields; the
  `PaymentDispute` collection and indexes are created at startup.

## Regression tests

`tests/integration/providerOutcomeAndDisputes.test.js` covers:

- a timed-out payment retry reusing the same Payment and provider key, including
  request-idempotency replay and wrong-body rejection;
- reconciliation retrying a lost provider response for the same payment;
- reconciliation checking a cancelled payment for a later provider success;
- a refund timeout keeping its reservation and being resolved by reconciliation
  with the same refund/provider key;
- external partial refunds recorded by provider refund id and own amount,
  including duplicate delivery;
- a late success after another payment settled creating exactly one excess
  refund;
- dispute payout hold, ledger debit, win reinstatement, duplicate delivery, and
  out-of-order dispute events;
- partial transfer reversals, cumulative progression, and a stale smaller
  event.

The FIN-2 suite continues to cover two concurrent refunds and the refund
reservation/policy invariants.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 95 suites / 656 tests passed |
| FIN-3 provider/dispute tests | 9 passed |
| `yarn audit:prod` | No production critical/high advisories |

## Remaining scope

`FIN-4` still owns gift-card/payout transaction invariants (including payout
fund reservation), and `FIN-5` remains the cross-ledger reconciliation/reporting
gate. Provider fees are not yet posted to the ledger, and live provider sandbox
validation remains a later operational gate.
