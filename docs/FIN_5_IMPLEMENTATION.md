# FIN-5 implementation notes

Date: 2026-12-24

This change implements the code portions of `FIN-5` (financial invariants,
reconciliation, and closure checks) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).
The restored-staging snapshot run and synthetic high-concurrency release
validation remain a release-owner operational gate; the overall launch verdict
remains **no-go**.

## What changed

### 1. Read-only financial-integrity report

Added `src/services/financialIntegrity.service.js`, available through:

- `GET /v1/admin/accounting/integrity` (`accounting.read`; optional `currency`,
  `limit`);
- `yarn check:financial-integrity` / `node scripts/check-financial-integrity.js`
  with `--currency`, `--limit`, and `--json` options;
- the scheduled job name `financial:integrity` (default heartbeat expectation
  every six hours).

The report has six checks and returns `report.ok`, a summary, per-check
`checked`/`issueCount` values, bounded issue samples with expected/actual
values, and availability breakdowns:

- `paymentTotals`: payment received/captured totals, refunded totals, reserved
  refunds, and payment refund status;
- `bookingTotals`: booking paid totals from payments, gift-card credit from
  redeem transactions, and amount due after gift-card credit;
- `giftCardIntegrity`: gift-card balance versus issue/redeem/refund/void and
  applied reversal movements, plus void/depleted status consistency;
- `invoiceIntegrity`: invoice arithmetic, balance, credited total from issued
  credit notes, and void invoice constraints;
- `ledgerKeys`: expected and actual keys for payment charges, refunds, payouts,
  gift-card purchases/issues/transactions, duplicate dedupe keys, and unposted
  provider fees;
- `payoutAvailability`: negative availability by currency and the component
  breakdown.

The endpoint and CLI are read-only with respect to financial records. The CLI
records the run/heartbeat and exits nonzero when `report.ok` is false; a failing
report is owner-visible through the job heartbeat (`financial:integrity`) and
the admin accounting endpoint.

### 2. Ledger-key-driven reconciliation

The payment/gift-card reconciliation job now finds work by missing or mismatched
ledger keys instead of relying only on recent status windows:

- `charge:<paymentId>` for succeeded payments, including succeeded payments
  older than 24 hours; a missing entry calls the idempotent side-effect repair or
  records the charge directly when the payment has refunds;
- `refund:<refundId>` for succeeded refunds (interrupted refund ledger paths);
- `payout:<payoutId>` for paid/partially reversed/processed payouts;
- `gift_card_purchase:<orderId>`, `gift_card_issue:<giftCardId>`, and the
  redeem/refund ledger keys for gift-card transactions;
- the provider-fee ledger key, posted from imported settlement fees.

Missing keys are repaired with idempotent upserts. Mismatched keys are never
silently overwritten: they remain reported and are counted as failed
reconciliation items.

Gift-card order reconciliation also finds fulfilled/paid orders with a card but
no `gift_card_order:<orderId>:recipient` notification (a missing delivery side
effect) and queues the delivery notification idempotently. A paid order whose
gift card already exists is advanced to `fulfilled` while repairing that path.
Delivery/notification failures are counted, not silently swallowed.

### 3. Provider fees and ledger definitions

Imported settlement report `feeMinor` rows are now posted to the ledger as
`provider_fee` entries: direction `out`, account `platform_cash`, deduplicated by
provider/type/provider transaction, with the representative settlement report
and entry IDs in metadata. Posting runs at import and on every payment
reconciliation, so imported or historical rows are backfilled idempotently.

Ledger cash is now defined as charges plus adjustments in minus refunds, payouts,
adjustments out, and posted provider fees. Gift-card liability is outstanding
active, unexpired card balances. Available to payout is ledger cash plus
gift-card purchase cash, less gift-card cash reversals and outstanding liability,
less unposted provider fees, pending refunds, pre-withdrawal dispute holds, and
pending/processing payout reservations. Posted fees are already in ledger cash
and are not deducted twice by `getPayoutAvailability`.

Dispute adjustments continue to be posted idempotently by the FIN-3 dispute
lifecycle (`charge.dispute.*`), now documented explicitly alongside provider
fees. `ledger.summary` reports `cash.providerFeesMinor` and subtracts it from
`netOperatingCashMinor`; the admin API and operations docs describe the
definitions.

### 4. Financial job item counts and stale work

`JobHeartbeat` now stores `lastRunAt`, `lastRunStatus`, `itemsChecked`,
`itemsSucceeded`, `itemsFailed`, `staleWorkCount`, and `lastRunSummary`.
`recordJobRun` is the wrapper used by financial jobs:

- every item attempt contributes to checked/succeeded/failed counts;
- failed items leave the job degraded and do not update `lastSuccessAt`;
- stale work count is stored even for a successful run;
- `GET /v1/admin/jobs` and the job detail expose the per-run counts and summary.

The payment reconciliation script combines payment, refund, ledger-repair,
gift-card reconciliation, delivery repair, and fee-posting counts into the
heartbeat. A run with any failed item is recorded as failed and exits nonzero.
The new financial-integrity script records check-level counts and issue counts;
a stale `financial:integrity` success raises the new monitoring alert.

## Regression tests

`tests/integration/financialIntegrityFin5.test.js` covers:

- a complete payment/gift-card/invoice/fee/payout workflow is clean through both
  the service and the admin API;
- mutations to payment, booking, gift-card, invoice, ledger, and availability
  data are detected with the expected check/reason;
- provider fees post once and availability does not double count them;
- a succeeded payment older than 24 hours missing its charge ledger key is
  repaired;
- an interrupted succeeded refund missing its refund ledger key is repaired;
- a fulfilled gift-card order missing its delivery notification, purchase ledger,
  and issue ledger is repaired;
- job heartbeats expose item counts, failed runs are degraded, and stale work is
  recorded;
- a mismatched ledger key is reported and reconciliation counts it as failed.

The existing refund, payout, gift-card, invoice, reporting, and reconciliation
suites continue to pass.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 98 suites / 684 tests passed |
| FIN-5 regression file | 8 passed |
| `yarn audit:prod` | No production critical/high advisories |
| `yarn check:financial-integrity` | Exercised through the service/API/CLI path |
| OpenAPI/SDK regeneration | In sync |

## Remaining operational gate

The last FIN-5 plan checkbox is intentionally not claimed: a release owner must
run `yarn check:financial-integrity` against a restored staging snapshot and a
synthetic high-concurrency dataset before launch, record the resulting report,
and assign an owner to every remaining issue. Local tests and the healthy
synthetic fixture are not a substitute for that staging verification.
