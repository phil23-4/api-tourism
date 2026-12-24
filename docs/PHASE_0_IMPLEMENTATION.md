# Phase 0 implementation notes

Date: 2026-12-24

This change implements the `BASE-1` safety and test-harness foundation from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).
It does not change the API response contract or any financial or authorization
business rule. The overall production launch verdict remains **no-go** until
the Phase 1 financial and Phase 2 identity fixes are complete.

## What changed

### 1. Tests cannot load the local production-style `.env`

Previously, Jest tests loaded the repository-root `.env` through the normal
config path. A developer machine with a production-labelled `.env` could
therefore fail tests or, worse, make test behavior depend on local secrets.

- `tests/setupEnv.js` runs through Jest's `setupFiles`. It forces
  `NODE_ENV=test` and points `DOTENV_CONFIG_PATH` at
  `tests/fixtures/empty.env`.
- `src/config/config.js` honours `DOTENV_CONFIG_PATH` and suppresses dotenv's
  informational logging. Normal application runs still load `.env`.
- Test settings now come only from explicit process environment variables or
  the Compose test overlay.
- The existing `_test` database-name guard and `NODE_ENV=test` guard remain in
  `tests/utils/setupTestDB.js`.

### 2. CI and tests use a MongoDB replica set

Financial fixes need multi-document transactions, which require a replica set.

- The CI job now starts MongoDB 7 as `rs0` with an explicit container command,
  initializes the replica set, waits for a writable primary, and uses
  `replicaSet=rs0` in both Mongo connection URLs.
- `tests/utils/transactions.js` provides a session helper for transaction
  tests. `tests/integration/transactionHarness.test.js` verifies that the test
  database is a replica set, commits two documents atomically, and rolls back
  a failed multi-document transaction completely. It intentionally fails when
  pointed at standalone MongoDB.
- The existing Compose base/test configuration already runs a single-node
  replica set; the test overlay continues to use it.

### 3. Deterministic concurrency and failure controls

The next work packages need to reproduce races and ambiguous provider outcomes
without relying on timing sleeps.

- `tests/utils/interleaving.js` provides a promise gate and a multi-participant
  barrier. A test can pause concurrent operations after their reads, wait until
  every participant reaches the barrier, and release all writes together.
- `tests/utils/faultInjection.js` provides:
  - a timeout error before the provider accepts a request;
  - a provider operation that succeeds once and then loses its response;
  - concurrent duplicate delivery helper for webhook-style tests.
- `tests/utils/processRestart.js` runs a worker script in a fresh Node process
  against the same test database for restart/recovery scenarios.
- Unit coverage for these controls lives in
  `tests/unit/utils/testHarness.test.js`.

### 4. Documentation and test setup updates

- `.env.example`, `README.md`, `CONTRIBUTING.md`, `docs/CONFIGURATION.md`, and
  `docs/OPERATIONS.md` now show replica-set URLs and explain the test
  environment isolation.
- Local development setup now starts a single-node replica set and initializes
  it before running the application.
- The remediation plan records Phase 0 completion and keeps later work
  explicitly pending. The no-live-payments freeze and owner assignment remain
  solo-maintainer release actions, not code-enforced controls.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 90 suites / 628 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier check on changed JavaScript | Passed |
| Integration transaction harness | Commit and rollback passed |

The GitHub Actions and Docker workflows themselves were not executed locally;
the CI workflow configuration is parsed and asserted by
`tests/unit/config/deployment.test.js`.

## Local test commands

The replica-set requirement applies to every full-suite run:

```bash
MONGODB_TEST_URL='mongodb://127.0.0.1:27017/zim_tourism_test?replicaSet=rs0' \
  JWT_SECRET=test-secret yarn test
```

The suite does not read the repository-root `.env`. Use `yarn docker:test` to
run against the Compose-managed replica set instead.

## Follow-up

Phase 1 (`FIN-1` through `FIN-5`) is the next implementation gate. Each financial
work package must add its race/failure regression tests using the harness added
here and must add per-path transaction assertions where the fix uses transactions.
