# FIN-4 implementation notes

Date: 2026-12-24

This change implements `FIN-4` (gift-card, payout, and reversal invariants) from
the [production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).
It removes the concurrent redemption debit/credit split, makes payout
affordability a reservation rather than a read-then-insert check, and closes the
gift-card reversal cap race.

The overall production launch verdict remains **no-go**; `FIN-5`, identity
fixes, and the operational gates are still required.

## What changed

### 1. Transactional, versioned gift-card redemption

- `GiftCard` now has a `version` field. Redemption, void, restoration, and
  balance-mutating reversal operations increment it; `updateGiftCard` only sets
  its allowed fields and nudges the version instead of saving a whole document.
- `redeemForBooking` now runs the card debit, `GiftCardTransaction`, ledger
  entry, guarded booking credit, and deposit-schedule recalculation in one
  transaction.
- The booking credit is an atomic guarded update (`giftCardCreditMinor` and
  `amountDueMinor` match the state that was read). Only after that succeeds does
  a second guarded claim derive `paymentStatus: "paid"`, `fullyPaidAt`, and the
  pending-to-confirmed transition from the resulting `amountDueMinor === 0`.
- Trying to redeem the same code concurrently resolves to one accepted
  redemption and one conflict/eligibility rejection, never a double card debit
  with a single booking credit.
- `voidGiftCard` conditionally claims the version and status it read. `checkBalance`
  expiry also uses a versioned conditional update. A concurrent void cannot
  overwrite a redemption's balance or status.

### 2. Retryable redemption operation key

- `GiftCardTransaction` has a nullable `operationKey` with a unique partial
  index on `(booking, operationKey)`.
- The redemption route passes its `Idempotency-Key` into the service. The key is
  stored on the redemption transaction before the transaction commits, so a
  retry after a committed-but-lost response returns the original transaction
  and never debits a second card or adds a second credit.
- Reusing the same operation key with a different card code returns
  `409 GIFT_CARD_OPERATION_CONFLICT`. A concurrent duplicate key is caught from
  the unique index and replayed from the winning transaction.

### 3. Cancellation restores gift-card credit

- Cancellation now computes the policy refund against combined cash and
  gift-card tender, not only `paidAmountMinor`.
- `Booking.giftCardRefundDueMinor` records the restorable card share and
  `Booking.giftCardRefundedMinor` the amount actually restored.
- The cancellation and hold-expiry transactions restore that share to the
  original card(s) with `GiftCardTransaction.type = "refund"` and a
  `gift_card_refund` ledger entry (direction `in`, account `gift_card_liability`).
  Any remaining policy amount is refunded against external payments.
- `refreshBookingRefundState` includes gift-card restoration in
  `refundAllocatedMinor` and in the `refundStatus` reconciliation, so a fully
  gift-funded cancellation reports the real refund value instead of zero.
- `CreditNote`, invoice totals, and external payment refund caps therefore see
  the gift-card share as part of the same policy allocation.

### 4. Payout availability and settlement reservation

- Added `ledgerService.getPayoutAvailability(currency, { session, excludePayoutId })`.
  Its breakdown includes:
  - charges, refunds, adjustments, and paid payouts from the ledger;
  - gift-card purchase cash minus `gift_card_reversal` cash returned to purchasers;
  - outstanding active, unexpired `GiftCard.balanceMinor`;
  - provider fees from imported `SettlementEntry.feeMinor`, deduplicated by
    provider transaction;
  - pending/`requires_reconciliation` refunds;
  - open disputes before funds are withdrawn (already-withdrawn amounts are in
    the ledger adjustment and are not counted twice);
  - pending/processing payouts as reservations.
- `PayoutAvailability` is a small per-currency conflict document. `createPayout`
  locks it, computes availability, and inserts the pending payout in one
  transaction, so two concurrent payout requests cannot both spend the same
  balance. The pending row is the reservation.
- Stripe Connect creation re-checks settlement funds before calling
  `createTransfer`; `markPayoutPaid` runs a transactional re-check excluding the
  payout's own reservation, then records the payout ledger entry atomically
  with the `paid` status. A drained pending payout returns
  `409 PAYOUT_INSUFFICIENT_BALANCE` and remains `pending`.
- Removed the `providerAccountId` bypass. `POST /v1/payouts` always resolves the
  recipient's own `PayoutAccount`, requires `onboardingComplete`,
  `payoutsEnabled`, and `status: "active"`, and rejects a different supplied id
  with `400 PAYOUT_ACCOUNT_MISMATCH`.

### 5. Gift-card reversal reservation and recovery

- `recordProviderReversal` now runs in a transaction. Before creating a new
  reversal it writes the cumulative `reversedMinor` reservation on the order
  and refuses to pass `amountMinor`; concurrent attempts serialize on that order
  document and retry, making the cap atomic.
- A legacy or interrupted pending reversal reserves its amount on resume by
  recomputing from existing reversal rows; replaying a completed provider id is
  an idempotent no-op.
- Card debit, `reversalIds`, applied/shortfall fields, ledger entries, exception
  creation, reversal completion, and order totals commit together. All ledger
  writes use the transaction session and are idempotent by reversal id.
- Ledger entries for the cash and liability legs are issued sequentially inside
  the session (MongoDB sessions cannot safely issue parallel transaction ops).

### 6. Credit notes, invoice voids, and reporting

- Credit-note issuance already used an atomic `$inc` with a guard on
  `totalMinor - creditedMinor`, and `voidInvoice` already uses a conditional
  status/zero-paid/zero-credit claim from FIN-2. FIN-4 adds concurrency coverage
  for total overflow, void-vs-credit interleaving, and rollback of the invoice
  increment when the credit-note write fails.
- `gift_card_refund` was added to the ledger enum, ledger filters, accounting
  exports, and the `ledger.summary` report. The summary now exposes
  `giftCards.restoredMinor` and includes it as an increase to outstanding
  liability.
- OpenAPI and SDK types include the new booking refund fields and the complete
  ledger type/account enums. API, architecture, and operations docs describe
  the new payout availability, account rules, and ledger movements.

## Migration / deployment

`yarn migrate:fin4` runs the idempotent
[`scripts/backfill-fin4.js`](../scripts/backfill-fin4.js) backfill:

- missing `GiftCard.version` fields default to zero;
- missing `Booking.giftCardRefundDueMinor` / `giftCardRefundedMinor` fields
  default to zero;
- `PayoutAvailability` USD and ZiG documents are created if missing.

Use `node scripts/backfill-fin4.js --dry-run` to inspect counts first. Run
`NODE_ENV=production node scripts/migrate-indexes.js` as usual for the new
partial unique index on gift-card transactions, the payout-availability unique
currency index, and the new collection.

Historical already-cancelled bookings are not restated automatically; the
restoration path applies to cancellations and hold expiries from this code
version onward. Existing in-flight/pending reversal rows are handled on resume
without a data rewrite.

## Regression tests

`tests/integration/financialInvariantsFin4.test.js` covers 18 cases:

- concurrent redemption conservation, operation-key replay/conflict, and
  rollback of a failed ledger write;
- concurrent void versus redemption without a stale overwrite;
- full gift-card cancellation, mixed gift/cash cancellation, and hold expiry;
- availability with provider fees, pending refunds, open disputes, gift-card
  purchase cash, outstanding liability, and pending payout reservations;
- concurrent payout reservation, settlement re-check, and settlement rollback;
- Stripe Connect account requirement/readiness/mismatch enforcement;
- concurrent credit-note overflow, credit-note write rollback, and concurrent
  invoice void/credit-note winner consistency;
- concurrent reversal cap, resumed pending reversal, and reversal write
  rollback/retry.

The existing FIN-2 refund/credit-note concurrency suite and all prior FIN
suites continue to pass.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 97 suites / 676 tests passed |
| FIN-4 invariant regression file | 18 passed |
| FIN-4 backfill regression | 1 passed |
| `yarn audit:prod` | No production critical/high advisories |
| `yarn migrate:fin4 --dry-run` | Passed against the test database |
| OpenAPI/SDK regeneration | In sync |

## Remaining scope

`FIN-5` still owns the read-only financial-integrity report, broader
reconciliation coverage, job item-level results, and posting provider fees to
the ledger. FIN-4 only deducts imported fees from payout availability and keeps
the existing legacy net-cash definition unchanged.
