# Operations

Runbook-style guide for running, deploying, and maintaining the Zim Tourism API.
Configuration details live in [CONFIGURATION.md](./CONFIGURATION.md); the
lifecycle behavior behind the jobs is described in
[ARCHITECTURE.md](./ARCHITECTURE.md#soft-delete-and-restore).

## Contents

- [Prerequisites](#prerequisites)
- [First-time setup](#first-time-setup)
- [Running the service](#running-the-service)
- [Seed data](#seed-data)
- [Scheduled maintenance jobs](#scheduled-maintenance-jobs)
- [Payments and webhooks](#payments-and-webhooks)
- [Deployment checklist](#deployment-checklist)
- [Monitoring and health](#monitoring-and-health)
- [Logging](#logging)
- [Backups and disaster recovery](#backups-and-disaster-recovery)
- [Security operations](#security-operations)
- [Troubleshooting runbook](#troubleshooting-runbook)
- [Scaling notes](#scaling-notes)

## Prerequisites

| Requirement | Version | Notes |
| --- | --- | --- |
| Node.js | 26.x | Declared in `package.json` `engines` and used by CI/Docker |
| Yarn | 1.22.x | Classic Yarn; `yarn.lock` is committed. `postinstall` runs `patch-package` |
| MongoDB | 7+ | Docker Compose runs a single-node MongoDB 7 replica set; CI uses MongoDB 7 |
| Docker Compose | v2 | Only needed for the Docker workflows; use `docker compose`, not legacy `docker-compose` |
| Cloudinary account | — | Required only for upload endpoints |
| SMTP server | — | Required only for password-reset/verification/restore emails |

Native `sharp` binaries are installed per platform; use the same OS/architecture
for install and runtime (Docker handles this in the image).

## First-time setup

```bash
# 1. Install dependencies (also applies patches/ and installs Husky hooks)
yarn install

# 2. Create local configuration
cp .env.example .env
# edit .env: MONGODB_URL, MONGODB_TEST_URL, JWT_SECRET, SMTP, Cloudinary

# 3. Start a single-node MongoDB 7 replica set (or point MONGODB_URL at Atlas)
docker run --rm -d -p 27017:27017 --name zim-mongo mongo:7 --replSet rs0 --bind_ip_all
docker exec zim-mongo mongosh --quiet \
  --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "127.0.0.1:27017"}]})'

# 4. Optional: load demo content
NODE_ENV=development yarn seed:zimbabwe

# 5. Start the dev server (Swagger UI at http://localhost:3000/v1/docs)
yarn dev
```

Smoke test:

```bash
curl -s http://localhost:3000/health
curl -s http://localhost:3000/ready
TOKEN=$(curl -s -X POST http://localhost:3000/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@zimbabwetourism.co.zw","password":"ExploreZim2027!"}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).tokens.access.token')
curl -s "http://localhost:3000/v1/tours?limit=2" -H "Authorization: Bearer $TOKEN"
```

For tests, use a separate replica set and a database whose name ends in `_test`,
then set `MONGODB_TEST_URL` with `?replicaSet=rs0`; the harness refuses any other
database and verifies transaction support. Jest ignores the repository-root
`.env`, so pass the test URL and `JWT_SECRET` in the process environment (or use
`yarn docker:test`).

## Running the service

| Mode | Command | Behavior |
| --- | --- | --- |
| Development | `yarn dev` | Nodemon, `NODE_ENV=development`, docs enabled, no rate limits |
| Local Docker (dev) | `yarn docker:dev` | Compose v2 app + local-only MongoDB 7 replica set; mounts source and exposes MongoDB for local tools |
| Local Docker (test) | `yarn docker:test` | Runs `yarn test` against `zim_tourism_test` in the local replica set and exits with Jest's status |
| Production | Release workflow (see [ADR 0001](./adr/0001-production-topology.md)) | Digest-pinned image on the managed container platform, managed MongoDB, runtime secret-store injection |
| Local production-mode smoke | `yarn docker:smoke` | CI-style smoke with an explicit external `MONGODB_URL` and an ephemeral test DB; not a deployment path |

`yarn start` (PM2) and plain `node src/index.js` remain legacy local diagnostics,
not supported production deployment paths.

Startup only begins listening after MongoDB connects and all model indexes are
initialized. A failure at any step exits non-zero. Shutdown handling: `SIGTERM`/
`SIGINT` stop the listener, close idle connections, disconnect MongoDB, and force
exit after `SHUTDOWN_TIMEOUT_MS`.

## Seed data

`NODE_ENV=development yarn seed:zimbabwe` (or
`NODE_ENV=development node scripts/seed-zimbabwe.js`) populates the database at
`MONGODB_URL` with a complete demo dataset:

| Entity | Count |
| --- | --- |
| Users | 10 (1 admin, 1 lead guide, 2 guides, 6 travelers) |
| Profiles | 10 |
| Destinations | 10 |
| Attractions | 23 |
| Tours | 18 |
| Reviews | 100 (3 per tour, 2 per attraction) |

The seed is **idempotent** (upserts by natural keys), runs a field audit and fails
if any schema key is missing, recalculates rating caches, and does not fabricate
operational collections (`tokens`, `auditEvents`, `restoreRequests`,
`deletionBatches`, `jobLocks`).

Demo accounts (all share the demo password):

| Email | Role |
| --- | --- |
| `admin@zimbabwetourism.co.zw` | admin |
| `rudo.guide@zimbabwetourism.co.zw` | leadGuide |
| `farai.guide@zimbabwetourism.co.zw` | guide |
| `nomsa.guide@zimbabwetourism.co.zw` | guide |
| `tariro.mupfumi@example.com` | user |
| `kudzai.sibanda@example.com` | user |
| `nyasha.banda@example.com` | user |
| `thabo.ncube@example.com` | user |
| `chipo.marufu@example.com` | user |
| `simba.mutasa@example.com` | user |

Development password: `ExploreZim2027!`. Override with `SEED_USER_PASSWORD`.
Production seeding requires a non-default `SEED_USER_PASSWORD` of at least 12
characters; the seed refuses to run without one. Set `SEED_ADMIN_EMAIL` to
assign seeded content to an existing admin.

Safety flags:

```bash
node scripts/seed-zimbabwe.js --allow-test        # disposable test database only
node scripts/seed-zimbabwe.js --allow-production  # requires a unique SEED_USER_PASSWORD
```

Before using seeded data in production: change every demo password, replace the
illustrative Unsplash/avatar image URLs with licensed Cloudinary uploads, and
remove accounts you do not need. Production seeding requires the explicit flag,
a non-default `SEED_USER_PASSWORD`, and is almost never appropriate.

### Legal content seed and publication

Legal documents are versioned runtime records and are **not** part of the demo
seed. Source files live in [docs/legal/](./legal/README.md) with a manifest and
a change log; publication is gated on qualified Zimbabwean counsel review and
the open business decisions in
[OPERATOR_ONBOARDING_IMPLEMENTATION.md](./OPERATOR_ONBOARDING_IMPLEMENTATION.md)
(section 18). Drafts may be seeded at any time; publishing validates that every
`{{placeholder}}` resolves from the platform settings singleton and that the
settings are complete.

```bash
yarn migrate:indexes                               # builds new legal indexes after deploy
yarn legal:seed --dry-run                          # inspect manifest/files only
yarn legal:seed                                    # upsert draft versions; never modifies published/retired rows
yarn legal:seed --publish --actor-email admin@example.com --kind privacy_policy,terms_of_service
```

In production, write commands additionally require `--allow-production`.
`--publish` requires an actor account with the `legal.publish` permission; it is
recorded as `publishedBy` and in the audit event. Set platform settings first
through `PUT /v1/admin/legal/settings` (permission `legal.publish`). Refund
policy, park-fee notice, and partner agreement seeds intentionally contain
unresolved `refundPolicy.*`, `parkFees.*`, or `agreement.*` tokens and fail
publish until those section 18 decisions are made in code/content.

Published content is immutable. To correct or update a document, add a new
manifest entry with a new `version` (for example `1.0.1`), seed it, and publish
it; the previously published version is retired in the same transaction.
Retiring a document without a replacement removes it from public reads
immediately. Search audit events for `legal_document.published`,
`legal_document.retired`, and `platform_settings.updated` to review changes.

## Scheduled maintenance jobs

There is **one worker runtime** (see
[ADR 0002](./adr/0002-worker-runtime.md)). By default the API process starts the
same runtime in-process: after it starts listening, it runs immediately and then
once per `WORKER_INPROCESS_INTERVAL_SECONDS` (60 by default), picking every due
job from the schedule registry and its MongoDB heartbeats. This works without a
platform cron, so exports and the notification outbox are processed on a web
service-only deployment. Jobs use the same MongoDB leases, so multiple API
instances are safe and a second live worker skips the job.

You can also invoke the runtime from a platform scheduler once per minute (its
heartbeats and due selection are shared with the in-process scheduler):

```bash
NODE_ENV=production node scripts/run-worker.js
```

`node scripts/run-worker.js --job=<name>` runs one job explicitly;
`--all` forces every registered job; `yarn worker:list` prints the names. The
legacy per-job scripts remain compatibility wrappers but must not be scheduled
as separate workers. Set `WORKER_INPROCESS_ENABLED=false` when a platform cron
is the only intended trigger; leases still make a mixed rollout safe.

| Worker job | Schedule | Purpose |
| --- | --- | --- |
| `expire-booking-holds` | every minute | Expire unpaid booking holds and release capacity |
| `notifications:schedule` | every 10 minutes | Enqueue booking reminders and review requests |
| `notifications:send` | every minute | Send the durable notification outbox |
| `reconcile-payments` | every 5 minutes | Reconcile stale payments, refunds, ledger keys, and gift cards |
| `operations:process` | every minute | Process queued bulk operations and expire approvals |
| `exports:process` | every minute | Generate exports and remove expired files |
| `announcements:process` | every minute | Queue due announcements and resume interrupted sends |
| `webhooks:reclaim` | every minute | Return expired webhook processing leases to a retryable state |
| `outbound-webhooks:deliver` | every minute | Deliver signed outbound webhook events, retrying with exponential backoff |
| `reconcile-soft-deletes` | every 15 minutes | Retry failed/stale deletion batches and remove orphaned children |
| `purge-deleted` | daily | Purge records past the deletion retention window |
| `financial:integrity` | every 6 hours | Run the read-only financial-integrity report |

Example single scheduler entry:

```cron
* * * * * cd /srv/api-tourism && NODE_ENV=production /usr/bin/env node scripts/run-worker.js >> /var/log/api-tourism-workers.log 2>&1
```

One-off maintenance jobs are not part of the worker schedule: run
`NODE_ENV=production node scripts/migrate-indexes.js` once per schema release,
the `backfill-*` scripts after legacy imports/upgrades, and
`NODE_ENV=production node scripts/check-booking-capacity.js` daily or after a
failed booking transition. See the deployment checklist for migration order.

The OPS-4 encrypted backup runner is a **separate platform task** (daily at
02:30 UTC): `NODE_ENV=production node scripts/backup-mongo.js` with
`deploy/backup.env.example` secrets. It is not one of `scripts/run-worker.js`'s
13 jobs; its `backup:mongodb` heartbeat and failure/staleness alerts are
registered in the job health view.

Behavior to expect:

- **Worker leases and counts:** every job run acquires a renewable lease in
  `job_locks` with an owner, fencing token, expiry, and heartbeat timestamp.
  The holder renews it while active; expiry or rejected renewal marks it lost,
  and a Mongoose write guard plus item-loop checkpoints make a lost holder fail
  with `JOB_LEASE_LOST` instead of writing. An expired lease is reclaimed by a
  fresh run. Each run records `itemsClaimed`, `itemsSucceeded`, `itemsFailed`,
  `itemsRetrying`, `itemsDeadLettered`, and `staleWorkCount` on its heartbeat;
  any failed/dead-lettered item records `lastRunStatus: failed` and the command
  exits non-zero. `GET /v1/admin/jobs` exposes the counts and lease metadata;
  Prometheus exposes backlog/dead-letter/expected-interval gauges and generic
  worker alerts. See [OPS_2_IMPLEMENTATION.md](./OPS_2_IMPLEMENTATION.md).
- **Admin operations** claims queued `BulkOperation` rows (including a `running`
  operation left by an expired worker lease, resetting its stale in-flight
  items), runs their
  registered action handlers, records per-item success/failure, and expires
  stale approval requests. It holds the `operations:process` lock and updates
  the matching `JobHeartbeat`.
- **Exports** claims queued `ExportJob` rows with a per-job `leaseOwner` and
  `leaseExpiresAt` lease, writes the generated file to the MongoDB GridFS
  `exports` bucket, records a SHA-256 checksum and row count, and removes files
  after `EXPORT_RETENTION_DAYS`. It holds the `exports:process` lock. A worker
  renews its lease while exporting; stale `processing` jobs whose lease expired
  are reclaimed and any previous GridFS file is removed before a new attempt.
  Completion updates require the same lease owner, so a worker that lost its
  lease cannot overwrite the new attempt. GridFS deletion failures are logged
  and surfaced; the `fileId` reference is kept for retry, not cleared. Failed
  jobs with a surviving file are also cleaned after retention.
- **Purge** only touches records whose `deletedAt` is older than
  `DELETED_RETENTION_DAYS`, skips records with pending restore requests, removes
  Cloudinary assets, anonymizes users with reviews (reviews are retained), and is
  limited to 100 records per type per run. Run it more often if you accumulate
  deletions.
- **Reconcile** retries `failed` batches and `in_progress` batches older than
  five minutes, and re-deletes orphaned children whose parent is gone.
- **Payment reconciliation** polls stale in-flight, failed, cancelled, and
  `requires_reconciliation` payments (Stripe PaymentIntents and Paynow poll
  URLs), retries unknown Stripe operations with their persisted provider
  idempotency keys, resolves pending/unknown Stripe refunds (including the
  recent failed-refund lookback), repairs missing/mismatched charge, refund,
  payout, gift-card, and provider-fee ledger keys, and restores missing
  gift-card delivery notifications. It writes a `reconcile-payments` heartbeat
  with `itemsChecked`, `itemsSucceeded`, `itemsFailed`, and `staleWorkCount`;
  any failed item marks the run failed and leaves the job degraded. It is safe
  to run more often than the 15-minute staleness window; the lock prevents
  overlap.
- **Notification / outbound email worker** (`notifications:send` in the worker
  runtime) claims the durable `Notification` outbox, retries with exponential
  backoff, recovers stale locks, and now delivers auth verification, password-reset,
  account-existence/restore, and email-change messages (types `auth.*`). Auth
  mail is attempted immediately by the API request that enqueued it; this job
  retries anything that did not get through on the first attempt. It
  records `itemsChecked`/`itemsSucceeded`/`itemsFailed`/`staleWorkCount` on the
  `notifications:send` heartbeat (including `itemsRetrying` and
  `itemsDeadLettered`) and exits non-zero when any item failed.
  Password-reset and verification sends are queued before the SMTP call, so a
  mail-server outage does not lose the message.
- **Financial integrity report** (`yarn check:financial-integrity`, also
  `GET /v1/admin/accounting/integrity`) is read-only. It verifies payment
  received/refunded totals, booking paid/due/gift-card credit, gift-card
  balances and transactions, invoice totals and credit notes, ledger dedupe
  keys, and payout availability. It exits non-zero and records a failed
  `financial:integrity` heartbeat when any check has issues.
- A request `Idempotency-Key` that receives a 5xx/408 is retained as
  `retryable` rather than deleted. An operator or client should retry the same
  path and body with that key; a different body is still rejected.
- **Payout availability** includes pending refunds, pre-withdrawal dispute
  holds, unposted provider settlement fees, gift-card purchase cash net of
  outstanding active card balances, and pending/processing payouts. Posted
  `provider_fee` entries are already in ledger cash and are not deducted twice.
  A pending payout reserves its amount; `mark-paid` re-checks funds excluding
  its own reservation. A Stripe Connect recipient must have an active, fully
  onboarded account with payouts enabled; a supplied `providerAccountId` cannot
  bypass that check.
- **Financial definitions:** ledger cash is charge receipts plus in-adjustments
  minus refunds, payouts, out-adjustments, and posted provider fees. Gift-card
  liability is the sum of active, unexpired card balances; purchase cash less
  that liability (and reversal cash) contributes to availability. Available to
  payout is that cash plus gift-card cash less the remaining liability, unposted
  fees, pending refunds, pre-withdrawal dispute holds, and already-reserved
  pending/processing payouts. Imported settlement fees are posted once as
  `provider_fee` entries deduplicated by provider transaction.
- Each job logs `Another purge run is active; skipping`, `Another reconciliation
  run is active; skipping`, or `Another booking hold expiry run is active;
  skipping` when its lock is held — that is normal, not an error. Export workers
  log a lease-loss warning when another worker reclaimed a stale job.
- Hold expiry updates the booking, releases departure capacity, and returns
  gift-card credit in one transaction. A failed item rolls back, counts in
  `itemsFailed`, degrades the heartbeat, and remains retryable; the next run can
  recover it without double-releasing capacity.
- If a job is killed mid-run, its lock expires (15 minutes) and the next run
  proceeds.
- Audit events expire automatically via TTL after `AUDIT_RETENTION_DAYS`.
- **Auth abuse controls** (`RateLimitCounter`, `AuthThrottle`) are stored in
  MongoDB and shared by every API process. Login/MFA failures and counted
  forgot-password/verification-resend attempts apply exponential backoff keyed
  by the normalized account and IP; a blocked request returns `429 RATE_LIMITED`
  with `Retry-After`. Successful credential verification clears the relevant
  failure state. Administrators must enroll MFA in production by default.

## Admin security operation notes

- **MFA**: enroll through `POST /v1/auth/mfa/setup` and
  `POST /v1/auth/mfa/confirm`, storing the one-time recovery codes offline.
  In production `MFA_ENCRYPTION_KEY` is required and must be independent of
  `JWT_SECRET`; rotating JWT therefore does not invalidate MFA credentials.
  TOTP secrets and recovery-code hashes carry a key version prefix. To rotate:
  set `MFA_ENCRYPTION_KEY` to the new key, set `MFA_ENCRYPTION_KEY_ID` to a new
  id, copy the old key into `MFA_ENCRYPTION_PREVIOUS_KEYS` as JSON
  (`{"v1":"old-key..."}`), and deploy. Existing TOTP secrets and recovery codes
  remain verifiable through the previous key id. Run
  `NODE_ENV=production yarn mfa:rotate-encryption` to re-encrypt TOTP secrets
  to the current key. Recovery-code hashes are one-way and remain verifiable
  while their key id stays in the previous-key map; have those users regenerate
  recovery codes before removing the old key. Never remove a previous key until
  the rotation script reports no old recovery hashes and all pending credentials
  have been rotated.
- **Break-glass access**: if the admin IP allowlist is enabled and an
  administrator loses network access, add the trusted office/VPN CIDR to
  `ADMIN_IP_ALLOWLIST_STATIC_CIDRS` and restart the API. The static CIDRs are
  combined with the database policy and are not editable through the API.
- **Audit retention**: changing `audit.retentionDays` through
  `/v1/admin/security/policy` recalculates `expireAt` for existing events
  relative to their `createdAt`. This can make events older than the new
  retention window eligible for MongoDB TTL removal almost immediately.
- **Audit exports**: dedicated audit exports use the normal exports worker;
  schedule `scripts/process-exports.js` and download completed files through
  `/v1/admin/exports/:exportId/download` before `EXPORT_RETENTION_DAYS`.

## Operational monitoring

`GET /v1/admin/jobs` exposes job heartbeats and Mongo lease records (owner,
`fencingToken`, `heartbeatAt`, expiry, and remaining time). It is read-only: it
never releases a lease or starts a job. A job is reported as `stale` when its
last success is older than twice the expected interval, and as `degraded` when
its latest error is newer than its latest success. Heartbeats and counts are
written by the shared worker runtime; this endpoint only surfaces them. Notification delivery errors and webhook processing errors
are available from their respective read endpoints, and deletion batches can be
inspected with their audit history without changing restore state.

## Payments and webhooks

Enable payments only after the provider credentials and public callback URLs are
set in the environment.

**Stripe**

1. Set `STRIPE_SECRET_KEY` and create a webhook endpoint pointing at
   `https://<api-host>/v1/webhooks/stripe`.
2. Subscribe to `payment_intent.succeeded`, `payment_intent.payment_failed`,
   `payment_intent.amount_capturable_updated`, `payment_intent.canceled`,
   `charge.refunded`, `charge.refund.updated`, `refund.updated`,
   `charge.dispute.created`, `charge.dispute.funds_withdrawn`,
   `charge.dispute.funds_reinstated`, `charge.dispute.closed`, and
   `transfer.paid`/`transfer.failed`/`transfer.reversed` (for Stripe Connect
   payouts).
3. Copy the endpoint signing secret into `STRIPE_WEBHOOK_SECRET` and restart.
4. For Stripe Connect payouts, create connected accounts in Stripe, then pass the
   `acct_…` id as `providerAccountId` when creating a payout.

**Paynow**

1. Set `PAYNOW_INTEGRATION_ID` and `PAYNOW_INTEGRATION_KEY`.
2. Set `PAYNOW_RESULT_URL` to the public
   `https://<api-host>/v1/webhooks/paynow` and `PAYNOW_RETURN_URL` to the
   storefront booking page.
3. Paynow signs status updates with a SHA-512 hash over the URL-decoded values in
   message order. The receiver rejects mismatches; do not terminate TLS with a
   body-rewriting proxy in front of the API.
   - `method: "paynow"` uses web checkout (`initiatetransaction`) and returns a
     `redirectUrl`.
   - `ecocash` and `onemoney` use Paynow's mobile endpoint
     (`remotetransaction`) and return `instructions` plus a poll URL.
   - `innbucks` uses express checkout and returns `authorizationCode` and
     `authorizationExpires` for the customer to complete in the InnBucks app.
   - Status polling sends an empty POST to the poll URL, as Paynow documents.
4. Paynow has no refund API. Refunds created for Paynow payments return
   `status: pending`, `manual: true`; settle the customer out of band and call
   `POST /v1/refunds/<refundId>/complete` with an `evidenceReference` so the
   reservation, ledger, booking totals, and invoice credit update.
5. Paynow test-mode integration IDs reject an `authemail` value that differs from
   the merchant's registered email address. The API sends the booking user's
   email as `authemail`, so use live credentials for customer traffic or test
   with a user whose email is the registered merchant email.

**Operational checks**

- `GET /v1/payments/ledger` (admin) shows charges, refunds, payouts, and net
  balances per currency. Use it to reconcile against the provider dashboard.
- If a webhook is missed, `POST /v1/payments/<paymentId>/sync` polls the provider
  immediately; the scheduled reconciliation job does the same for stale payments.
- Register the `reconcile-payments` cron entry above and alert on a stale
  `zim_tourism_job_last_success_timestamp_seconds{job="reconcile-payments"}`.
- Webhook event ids are retained for `PAYMENT_WEBHOOK_RETENTION_DAYS`; deleting
  them early weakens replay protection.

## Deployment checklist

Production follows the single topology in
[ADR 0001](./adr/0001-production-topology.md). There is no host, PM2, or
production-Compose deployment path.

1. **Merge and wait for the gates.** `CI`, CodeQL, and `Container Security` must
   succeed for the exact `master` commit. `Container Security` builds the image,
   generates the CycloneDX SBOM, scans it, and publishes the commit's candidate
   digest (`image-digest` artifact). A failed critical scan never publishes.
   The active `Protect main` ruleset requires `test`, `build-scan`, and both
   CodeQL language checks before merge; see the supply-chain section below.
2. **Configure the GitHub gate once.** The GitHub `production` environment needs
   at least one required reviewer. The branch ruleset and required checks are
   tracked in [deploy/github-ruleset-main.example.json](../deploy/github-ruleset-main.example.json)
   and have been applied to the repository; reapply with
   [scripts/apply-github-ruleset.sh](../scripts/apply-github-ruleset.sh) if
   settings drift. These are repository settings, not application code.
3. **Provision the topology.** Use a managed MongoDB replica set with
   authentication, TLS, high availability (at least three voting members), and
   continuous backup/PITR. Use a dedicated least-privilege database user.
   Configure `CLIENT_URL`, `CORS_ORIGINS`, and `TRUST_PROXY` for the platform, and
   set the reviewed `METRICS_*`, `OTEL_*`, `SENTRY_DSN`, and `RELEASE` values from
   the release platform (placeholder observability values fail production config).
4. **Dispatch the Release workflow from `master`** with a semver version such as
   `v1.4.0`. Its prepare job verifies the successful checks for the commit and
   downloads the scanned digest plus SBOM, then re-scans that exact digest for
   newly disclosed critical CVEs. The `promote` job pauses for the `production`
   environment reviewer, then tags the same digest and creates the GitHub
   release with the SBOM, manifest, deploy command, and previous-release
   rollback command. Never deploy a branch rebuild or `latest`.
5. **Back up**, then run migrations as a **one-off platform task using the new
   release's image digest**, with the same runtime secrets. For databases that
   predate the tracked framework, run the historical one-off scripts first:
   `yarn migrate:indexes` (it drops obsolete indexes and builds current ones; it
   refuses duplicate active reviews), `yarn migrate:refunds` when required, and
   `yarn migrate:fin4` after a `--dry-run` when crossing FIN-4. Then run
   `yarn migrate status` and `yarn migrate up` as described in
   [Schema migrations](#schema-migrations). Startup also awaits `model.init()`.
6. **Deploy the published immutable release** with `gh workflow run deploy.yml -f
   version=<version> -f reason=<ticket>`. The workflow verifies the release
   manifest and GHCR tag digest, calls the platform deploy webhook for the
   digest, and waits for `/health` and `/ready` 200. Roll out at least two
   stateless replicas; the platform injects secrets from its secret store (or
   mounts `SECRETS_DIR`); there is no repository `.env` in production. Confirm
   "Database indexes ready" and "Listening on port".
7. **Verify**:
   ```bash
   curl -fsS https://api.example.com/health
   curl -fsS https://api.example.com/ready
   ```
   Then exercise login, one read endpoint, and one protected write with a
   throwaway account.
8. **Schedule jobs** (purge, reconcile soft deletes, expire booking holds, and
   reconcile payments) as separate tasks from the same release digest.
9. **Smoke-test docs** only in development; `/v1/docs` is deliberately absent in
   production.
10. **Rollback**: use the previous published release version recorded in the
    release manifest's `rollback.previousVersion`/`command` (or release notes):
    `gh workflow run deploy.yml -f version=<previous-version> -f reason=rollback-from-<current-version>`.
    It deploys the previous immutable digest without rebuilding. For the latest
    tracked migration with a safe `down()`, roll it back first from a one-off
    task using the deployed image; otherwise restore the managed backup/PITR
    point and redeploy the matching release. Index migrations are not
    automatically reversed.

### Deploy or roll back a published release

The deploy workflow is the repeatable deployment path; it never rebuilds from a
branch and never resolves `latest`. A GitHub `production` environment reviewer
must approve it. Required repository secrets:

- `PRODUCTION_DEPLOY_WEBHOOK_URL` and `PRODUCTION_DEPLOY_WEBHOOK_TOKEN` — the
  platform deployment hook;
- `PRODUCTION_BASE_URL` — the public HTTPS base checked by the post-deploy probe.

The platform hook receives a POST JSON payload with `service`, `version`,
`imageReference` (immutable `repo@sha256:...`), `imageDigest`, `commitSha`,
`reason`, and `requestedBy`, and must set the service revision to that digest.
The workflow verifies the published GitHub release, release manifest, GHCR tag
digest, and immutable digest before invoking the hook, then waits up to five
minutes for `/health` and `/ready` both to return 200. It refuses to run if the
secrets are missing.

```bash
# Deploy a previously published release (version becomes the immutable image)
gh workflow run deploy.yml -f version=v1.4.0 -f reason=CHANGE-123

# Roll back to the previous published version recorded by the release manifest
gh workflow run deploy.yml -f version=v1.3.2 -f reason=rollback-from-v1.4.0
```

The release manifest records `deployment.command`,
`rollback.previousVersion`, and `rollback.command`; the GitHub release notes
contain the same commands and the exact image digest. Rollback does not rebuild
an image: it re-runs this same workflow with the previous immutable version.
If a database migration ran, restore the matching managed backup/PITR rather
than expecting index migrations to reverse themselves.

### Supply-chain and branch gate

- Every workflow `uses:` is pinned to a reviewed full commit SHA with its
  original version in a comment. Dependabot owns npm, github-actions, and Docker
  ecosystem updates; Docker base-image updates are grouped into a weekly PR.
- `Container Security` runs in addition to push/PR on a **daily schedule
  (03:17 UTC)** and manual dispatch. Its critical scan failure fails the run,
  and the Release workflow performs a fresh critical scan of the exact candidate
  digest before promotion, so newly disclosed base-image CVEs reopen the gate.
- The active default-branch ruleset (`Protect main`) prohibits deletion and
  non-fast-forward updates, requires pull requests, has no bypass actors, and
  requires the status checks `test`, `build-scan`, `Analyze (actions)`, and
  `Analyze (javascript-typescript)` with strict up-to-date branches. The `test`
  job covers lint, generated-contract drift, production dependency audit, and
  Jest; `build-scan` covers Compose validation, image build, smoke, SBOM, and
  Trivy. Release evidence also verifies both CodeQL language analyses directly
  (aggregate CodeQL is a code-scanning analysis, not a check-run).
- Reapply the reviewed ruleset with an admin-scoped GitHub token:
  `GITHUB_REPOSITORY=owner/repo bash scripts/apply-github-ruleset.sh`. Review
  its JSON diff first; repository rules live outside the application artifact.

### Proxy and CORS checks


- Behind nginx/ALB/PaaS, set `TRUST_PROXY` to the exact number of proxies. A
  wrong value either collapses every client into the proxy IP (rate limits too
  strict) or lets clients spoof `X-Forwarded-For` (limits too loose).
- In production, CORS defaults to `CLIENT_URL`. Set `CORS_ORIGINS` when the
  storefront, admin console, or partner portal run on different origins.
- Verify both with:
  ```bash
  curl -fsS https://api.example.com/health
  curl -i -H 'Origin: https://app.example.com' https://api.example.com/v1/tours | grep -i access-control
  ```

## Schema migrations

Schema changes are versioned in [`migrations/`](../migrations) and applied by
[`scripts/migrate.js`](../scripts/migrate.js). The runner records each applied
file in the `schemamigrations` collection with its SHA-256 checksum, timestamp,
duration, and release identifier. It serializes runs with the
`schema-migrations` job lock, so an API deployment and an operator task cannot
apply migrations concurrently.

### Commands

Run these against production from a one-off platform task using the release's
image digest and the same runtime secrets as the API:

```bash
NODE_ENV=production yarn migrate status
NODE_ENV=production yarn migrate up --dry-run
NODE_ENV=production yarn migrate up
NODE_ENV=production yarn migrate up --to 20270101000000-ensure-model-indexes
NODE_ENV=production yarn migrate down --dry-run
NODE_ENV=production yarn migrate down
```

- `status` lists each file as `pending`, `applied`, `modified`, or `missing`
  and summarizes the counts.
- `up` applies pending migrations in filename order and stops at the first
  failure; migrations that already completed stay recorded. `--to` stops after
  the named migration. `--dry-run` prints the plan without changing data.
- `down` rolls back the latest applied migration. `--name` is accepted only
  when that migration is currently the latest; roll back newer migrations
  first. `--dry-run` prints the target without reverting.

### Writing a migration

- Filename: `<YYYYMMDDHHMMSS>-<kebab-case>.js` in `migrations/`.
- Export `up(context)` and `down(context)`. The context provides `mongoose`,
  the registered `models`, and `logger`.
- Make `up()` idempotent: the tracking record is written only after `up()`
  resolves, so a crash between the change and the record means it runs again.
- Never edit or delete an applied file. `status`, `up`, and `down` detect
  checksum drift and refuse to proceed; add a new migration instead.
- Use additive writes and `createIndexes()`. Do not call `syncIndexes()` or
  drop collections/indexes in an up migration.
- Prefer a reversible `down()`. For irreversible changes, make `down()` a
  documented no-op and plan rollback via backup/PITR.

### Schema-change runbook (expand/contract)

1. **Back up and record the baseline.** Confirm the latest managed backup/PITR
   point and run `yarn migrate status`. Inject runtime secrets from the secret
   store; production never reads a repository `.env`.
2. **Expand first (backward-compatible).** Add new collections, optional
   fields/defaults, or indexes that the old application version can ignore.
   Run `yarn migrate up --dry-run`, then `yarn migrate up`, from a one-off task
   using the new release image before deploying that release to the service.
3. **Deploy the application version** that reads and writes the new shape.
   Startup still awaits `model.init()`, which creates declared indexes but is
   not a replacement for tracked data migrations.
4. **Contract last (destructive).** Remove old fields/collections or tighten
   validation only after every running replica and rollback target uses the
   new shape. Put destructive steps in a later migration. An application
   rollback after a destructive migration may require restoring from
   backup/PITR.
5. **Verify.** Run `yarn migrate status` (all `applied`), confirm `/ready`
   returns 200, and perform the release smoke read/write. A failed migration
   leaves later files pending; fix forward with a new migration or use
   `yarn migrate down` only for the latest applied file.
6. **Rollback.** Deploy the previous immutable release. Roll back the latest
   migration with `yarn migrate down` only when its `down()` is safe and the
   old code does not require the expanded state; otherwise restore the
   backup/PITR point and redeploy the matching release. Index-only migrations
   are not reversed automatically.

For databases that predate the tracked framework, run the historical one-off
scripts first (`yarn migrate:indexes`, and `yarn migrate:refunds` /
`yarn migrate:fin4` when applicable), then adopt the tracked baseline with
`yarn migrate up`. The first tracked migration
(`20270101000000-ensure-model-indexes`) is an idempotent index baseline; the
legacy scripts remain available for upgrades that need their drops/backfills.

## Monitoring and health

| Signal | Where | Interpretation |
| --- | --- | --- |
| Liveness | `GET /health` → 200 | Process is up; use for container/task restarts. It does not check MongoDB. |
| Readiness | `GET /ready` → 200/503 | Mongo connected and answering `ping`; use this separate probe for load-balancer traffic admission and alerts |
| Metrics | `GET /metrics` with bearer token | Prometheus request rate, latency, 5xx ratio, DB readiness (re-measured on every scrape), job freshness/backlog/dead letters, payment unknown states, reconciliation exceptions, webhook and email failures |
| Traces | OTLP endpoint | HTTP and MongoDB spans when `OTEL_ENABLED=true`; release id attached |
| Errors | Sentry | 5xx errors carry request ID, method, redacted route, and release |
| Response latency | Prometheus histogram / access logs | Watch list endpoints and `$geoNear` queries |
| Error rate | Prometheus 5xx ratio, Winston logs | `500` indicates a bug; `503` readiness points at Mongo |
| `429` rate | Access logs | Production limiters: auth is per IP, uploads are per account, and both return the standard JSON error envelope |
| Container task restarts | Platform task/revision events | Investigate memory limits, readiness failures, or repeated crashes |
| Stale batches | `deletion_batches` with `status != completed` | Reconcile job should clear; alert if persistent |
| Audit growth | `audit_events` count | TTL handles retention; verify index exists |

Prometheus rules live in [monitoring/alerts.yml](../monitoring/alerts.yml); the
SLOs, dashboard, Alertmanager example, and probe/edge limits are documented in
[monitoring/README.md](../monitoring/README.md). The rules cover `/ready`/
`zim_tourism_database_ready`, 5xx, latency, every worker heartbeat, backlog/
dead-letter growth, unknown payment/refund states, open reconciliation
exceptions, webhook failures, and dead-lettered email. `prometheus.yml` sends
alerts to `alertmanager:9093`; copy [monitoring/alertmanager.example.yml](../monitoring/alertmanager.example.yml)
into the deployment and replace its on-call webhook URL from the managed secret
store (do not commit a real receiver URL). Any `unhandledRejection`/
`uncaughtException` log exits the process by design and should also page.

Use [deploy/platform-probes.example.json](../deploy/platform-probes.example.json)
to provision **separate** probes: liveness `/health`, readiness `/ready` for
traffic admission. Do not use `/health` as the load-balancer readiness check.
Keep the platform's readiness failure threshold/period aligned with the
`ZimTourismDatabaseNotReady` rule (old data must be refreshed on scrape).
[deploy/reverse-proxy-limits.example.nginx.conf](../deploy/reverse-proxy-limits.example.nginx.conf)
shows matching body/header/read/write limits when the platform exposes proxy
settings. Set the platform log retention to a bounded size/count equivalent to
the Compose `10m × 5` per-container json-file defaults.

### Load test

Run the k6 read/write scenario against staging with a dedicated load-test
account:

```bash
BASE_URL=https://staging-api.example.com EMAIL=loadtest@example.com PASSWORD='...' \
  k6 run loadtest/api.js
```

Record the k6 summary as the baseline. The **Load Test** GitHub Actions workflow
is manual and uses `LOAD_TEST_BASE_URL`, `LOAD_TEST_EMAIL`, and
`LOAD_TEST_PASSWORD` secrets. See [loadtest/README.md](../loadtest/README.md).

## Logging

- Application logs go to stdout/stderr via Winston and are captured by the
  managed container platform. Compose bounds the app container's json-file log
  to five files of 10 MB; configure equivalent retention on the managed platform.
- HTTP access logs use Morgan with sensitive query/path values redacted. The
  request ID is returned in `X-Request-Id`, and an async request context adds
  `requestId` to application log records emitted while handling that request.
  Worker/background logs emitted outside a request do not have a request ID.
- Redaction covers token/refresh-token/verify/reset query values, API-key,
  secret/password/signature/verification-code style query values, and
  `/v1/public/invoices/<capability-token>` path segments. Logs never include
  request bodies or Authorization headers.
- In production only `info`, `warn`, and `error` are emitted; development emits
  all levels.
- Ship stdout to your log platform; the app does not rotate its own files. The
  container logging driver/platform retention handles rotation.

## Backups and disaster recovery

The reviewed policy is
[deploy/backup-policy.example.json](../deploy/backup-policy.example.json):
owner = database/platform on-call with a named recovery commander during an
incident; **RPO <= 5 minutes**, **RTO <= 60 minutes**; managed continuous
backup/PITR with a **7-day PITR window** and **35-day retention**; and a daily
encrypted offsite archive with 35-day retention. The policy lists all 59
required application collections. The machine-readable schedule is
[deploy/backup-schedule.example.json](../deploy/backup-schedule.example.json).

- **Managed MongoDB/PITR:** enable provider continuous backup/PITR on the
  production replica set. PITR needs a replica set plus continuous oplog
  retention (or the managed Atlas equivalent). The bundled single-node Compose
  replica set is for transactions/testing only, not production HA or PITR.
  Select the latest recoverable timestamp before a mutation when possible.
- **Credentials and separation:** the backup runner uses
  `BACKUP_MONGODB_URL`, a dedicated read-only backup role separate from the
  application `MONGODB_URL`. `BACKUP_STATUS_MONGODB_URL` is a small
  jobheartbeat-writer URL (or the app URL when policy allows). The restore
  operator/break-glass path holds `RESTORE_DRILL_URL` and
  `BACKUP_ENCRYPTION_KEY`. Store archives in a **separate backup/object-store
  account or encrypted mount outside the repository**, with object lock or
  versioning and a 35-day lifecycle rule. Never put the key in the archive or
  repository.
- **Encrypted offsite archive:** the daily platform task runs
  `node scripts/backup-mongo.js`. It calls `mongodump --archive --gzip`,
  encrypts the archive with AES-256-GCM and a fresh random IV, writes an
  atomic manifest with plaintext/ciphertext SHA-256 checksums, sizes, source
  database, timestamp, key id and retention, refuses existing artifacts, and
  refuses to write inside the repository. The manifest and `.archive.gz.enc`
  must stay together. `BACKUP_ENCRYPTION_KEY` is a 32-byte base64/64-hex value
  from the managed secret store; `BACKUP_ENCRYPTION_KEY_ID` records its key
  generation so old keys can be retained while their archives exist.
- **Heartbeat and backup-failure alert:** the runner records the
  `backup:mongodb` job heartbeat (success/failed, counts, summary) and the
  alerts are `ZimTourismBackupFailed` and `ZimTourismBackupStale` (25 hours).
  Route those through the Alertmanager on-call receiver. A failed/missing
  heartbeat is not a clean backup.
- **Cloudinary assets** are not backed up by MongoDB. Soft deletion keeps
  assets until purge; purges are irreversible. Keep Cloudinary backups or
  versioning if required.
- **Restore procedure:** stop writers, choose the managed PITR timestamp or
  decrypt/restore a certified archive into a **new** database,
  `_restore_drill` for rehearsal, deploy the matching app version, run
  `node scripts/migrate-indexes.js` if the schema changed, then start the app
  and verify `/ready`, indexes, and a representative read/write. Never restore
  a rehearsal over production in place.
- **Always rehearse into a disposable suffix:** commands refuse any restore
  target whose database name does not end in `_restore_drill` and refuse the
  source database as target. The default restore flow drops the disposable
  database after verification; set `RESTORE_DRILL_KEEP=1` only for
  post-mortem inspection. Never run purge for the first time directly in
  production.

### Encrypted-backup restore rehearsal

`node scripts/restore-backup.js` (`yarn restore:backup`) validates the manifest
checksums, decrypts the archive with `BACKUP_ENCRYPTION_KEY`, uses
`mongorestore` namespace mapping from the manifest source database to a new
`*_restore_drill` database, then runs `scripts/restore-verify.js`. That verifier:

1. confirms all 59 application model collections exist;
2. captures restored indexes, drops them on the disposable copy, rebuilds them
   from the current Mongoose models with `model.createIndexes()`, and compares
   every index key/unique/partial/TTL/sparse/collation option;
3. starts the real Express app in-process, calls `GET /ready` and requires 200;
4. creates/reads/updates/deletes a representative `AuditEvent`; and
5. prints elapsed time, counts and index totals, then drops the target.

```bash
BACKUP_MANIFEST=/secure/backups/zim-tourism-...manifest.json \
BACKUP_ENCRYPTION_KEY=... \
RESTORE_DRILL_URL='mongodb://restore-user:...@host/zim_tourism_restore_drill?replicaSet=rs0' \
  yarn restore:backup
```

The local synthetic rehearsal on 2026-12-25 restored `api_tourism_ops4_rehearsal_source`
(10 users, 18 tours, 100 reviews, 23 attractions, 10 destinations among 59
collections) from encrypted archive to a new database: 341 indexes rebuilt and
verified, `/ready` 200, representative read/write passed, **restore elapsed
11,710 ms**, **archive-age/data-loss window at restore 20 s**. The full evidence
is [ops4-restore-rehearsal-result.json](./ops4-restore-rehearsal-result.json).
This is a local synthetic backup, not a real staging/production backup; the
pre-launch staging rehearsal remains required and must attach its own elapsed
time and data-loss window to the policy record.

### Live-source restore drill

`scripts/restore-drill.sh` dumps the source database, restores into a
throwaway database ending `_restore_drill`, compares collection counts, then
runs the same `restore-verify.js` index-rebuild/app/read-write verification and
drops the throwaway database. It requires `mongodump`, `mongorestore`, and
`mongosh`.

```bash
SOURCE_MONGODB_URL='mongodb://.../zim_tourism' \
RESTORE_DRILL_URL='mongodb://.../zim_tourism_restore_drill' \
  yarn restore:drill
```

Run it against a staging dump on a schedule (or after schema changes), not
against production directly. `RESTORE_DRILL_SKIP_VERIFY=1` exists only for
diagnostics; a release rehearsal must not skip verification. `RESTORE_DRILL_KEEP=1`
keeps the target for investigation.

## Security operations

Privacy operations (consent records, DSAR access/erasure requests, retention
schedule, and legal/DPO open items) are documented in
[PRIVACY.md](./PRIVACY.md). Operators with `privacy.read` monitor
`/v1/admin/privacy/requests`; `privacy.manage` is required to approve or reject
erasure requests. Keep the consent backfill migration in the release
migration run when upgrading an existing database.

### Credential rotation runbook

Production credentials live in the platform's managed secret store only. Do not
edit a host `.env`. For every rotation: create a new secret version, roll a new
task revision on the **same released image digest** (config is read at startup),
verify the listed check, then disable the previous version. Keep the previous
task revision ready for rollback; keep the previous database user until the new
one is verified.

| Credential | Secret store keys | Procedure and verification |
| --- | --- | --- |
| JWT signing | `JWT_SECRET` | Generate a new ≥32-character random value and roll it. Existing access and refresh tokens become invalid, so schedule a low-traffic window and tell clients to sign in again. Verify a fresh login and one protected request, then confirm an old token is rejected. |
| MFA encryption | `MFA_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY_ID`, `MFA_ENCRYPTION_PREVIOUS_KEYS` | Add the new key under the next ID and put the old key in the previous-keys JSON. Roll, verify an existing user's MFA challenge still decrypts, then enroll and verify a new MFA secret. Remove the old key only after all MFA records are re-encrypted by the rotation process. |
| Payments | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYNOW_INTEGRATION_ID`, `PAYNOW_INTEGRATION_KEY` | Create the replacement key/webhook secret with the provider (restricted key where supported), store it, and roll. Send a signed test webhook, run `yarn payments:reconcile`/sync, and check a refund or payout lookup. Revoke the old provider secret after the new revision is healthy. |
| SMTP | `SMTP_USERNAME`, `SMTP_PASSWORD` | Create a provider credential/password, update the secret store, roll, and send a test reset email (check delivery and link host). Redirect credentials with the provider, then revoke the old password. |
| Cloudinary | `CLOUD_API_KEY`, `CLOUD_API_SECRET` | Create a replacement key pair in Cloudinary, store both values, roll, upload and delete a test image, then disable the old key. |
| MongoDB | `MONGODB_URL` | Create a new least-privilege database user with access only to this database. Set the new URI in the secret store, roll, verify `/ready` and a representative read/write, then delete the old user. Do not use cluster-admin credentials and keep TLS enabled. |

**Rehearsal.** Before launch, rehearse each row in staging using staging-only
credentials (never rotate shared production secrets for a drill). Record the
date, operator, old/new task revision, previous release digest, check result,
and rollback. The local configuration-level rehearsal is
`tests/unit/config/rotationRehearsal.test.js`: it replaces secret-store files for
all six credential classes and confirms a fresh production process loads every
new value (including `MFA_ENCRYPTION_PREVIOUS_KEYS`). Provider delivery and live
staging rotation still require the checklist above.

- **Ban demo data**: production seeding requires `--allow-production` and should
  be skipped entirely; if used, rotate all demo passwords immediately.
- **Ban demo data**: production seeding requires `--allow-production` and should
  be skipped entirely; if used, rotate all demo passwords immediately.
- **Audit access**: `/v1/audit-events` and restore endpoints require the admin
  role. Review pending restore requests regularly; an admin cannot approve their
  own request.
- **Database privileges**: the API needs read/write on its own database, index
  creation, and TTL support. It does not need cluster-wide admin.
- **Network**: terminate TLS at a proxy. Production CORS is allow-listed via
  `CLIENT_URL`/`CORS_ORIGINS`; wildcard origins are rejected in production.
- **Rate limiting** only exists in production; ensure the public deployment runs
  with `NODE_ENV=production`. `/v1` has a broad per-IP ceiling, authenticated
  requests have a per-user quota, and expensive operations have stricter limits.
- **Uploads** are validated by content, not just MIME type, and are size-capped.
  Cloudinary credentials stay server-side; never expose upload signatures
  publicly.

## Troubleshooting runbook

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Process exits with `Config validation error: "X" is required` | Missing/invalid env | Fix the managed secret-store value or deployment env; see [CONFIGURATION.md](./CONFIGURATION.md) |
| `Failed to start application` after retries | Mongo URI, network, Atlas IP allowlist, auth | Check `MONGODB_URL`, DNS, firewall, and Atlas access list |
| `/health` 200 but `/ready` 503 | Mongo disconnected or ping failing | Check Mongo health/failover; readiness recovers automatically |
| All protected routes return 401 after a deploy | Rotated `JWT_SECRET` or issuer/audience changed | Expected; clients must re-authenticate |
| 403 on a review update | Caller is not the original author (admins included) | Update with the author's token |
| 403 on a profile route | Caller is not the profile owner (admins included) | Use the owner account |
| 409 creating a review | User already reviewed that target | Use `PATCH` on the existing review |
| 409 restoring a resource | Parent still deleted, request not pending, purge claim active, or active review duplicate | Restore the parent first; retry a decision that lost its race; resolve the review conflict |
| 409 purging a resource | Retention not elapsed, pending restore request, or another purge claim | Wait for `DELETED_RETENTION_DAYS`, resolve the request, or let the claim lease expire |
| 409 `REVIEW_RESTORE_CONFLICT` | Another active review exists for that user and target | Keep the active review or resolve the duplicate before restoring |
| Duplicate key after deleting a review | Review uniqueness now applies to active reviews only | The new active review is valid; restore the old one only after resolving the conflict |
| `migrate-indexes` refuses to run | Duplicate active user/target reviews exist | Find and merge/delete duplicates, then re-run; use `--dry-run` to preview the review index change |
| Batch stuck in `in_progress`/`failed` | Interrupted cascade | Run `NODE_ENV=production node scripts/reconcile-soft-deletes.js` |
| Payment stuck in `requires_action`/`processing` | Webhook missed or customer abandoned checkout | Call `POST /v1/payments/:id/sync`; stale payments are handled by `scripts/reconcile-payments.js` |
| Payment/refund is `requires_reconciliation` | Provider timeout/lost response; outcome unknown | Retry the same request/idempotency key or run `scripts/reconcile-payments.js`; never create a second payment/refund attempt |
| Payout returns `409 PAYOUT_BLOCKED_BY_DISPUTE` | A Stripe payment dispute is open for the booking | Resolve the dispute in Stripe; the webhook clears `disputeHoldMinor` on close |
| Payout returns `409 PAYOUT_INSUFFICIENT_BALANCE` after creation | Refund, fee, dispute, or gift-card liability changed after reservation | Inspect availability; fail or reduce the pending payout before retrying settlement |
| Payout returns `400 PAYOUT_ACCOUNT_REQUIRED` or `PAYOUT_ACCOUNT_MISMATCH` | Recipient has no connected account, or the supplied id differs from the resolved account | Complete Stripe Connect onboarding for the recipient; omit the legacy `providerAccountId` assertion |
| Gift-card redemption retries the same `Idempotency-Key` | Client/API retry after a timeout or lost response | It replays using the stored redemption operation key; do not use a new key for the same logical redemption |
| Payment remains `requires_capture` | Stripe capture is manual and no one captured | Admin calls `POST /v1/payments/:id/capture` or cancel and retry |
| Webhook returns `400 PAYMENT_WEBHOOK_INVALID_SIGNATURE` | Wrong secret, proxy rewrote the body, or wrong raw-body mount | Verify provider secret and that the raw route is before JSON parsing |
| Paynow refund stays `pending` | Paynow has no automated refund API | Settle manually, then `POST /v1/refunds/:id/complete` with `{ "evidenceReference": "..." }` |
| Payout returns `409 PAYOUT_INSUFFICIENT_BALANCE` | Ledger balance is committed to charges/refunds/pending payouts | Review `GET /v1/payments/ledger`; settle or reduce the payout |
| Job says "Another … run is active; skipping" | Lock held by another run | Wait for it to finish or for the 15-minute TTL |
| Uploads return 400/413/415 | File too large, too many files, or unsupported content | Check 5 MB/9-file limits and allowed formats |
| `Cloudinary upload failed` | Credentials, quota, or network | Verify `CLOUD_*`; failed uploads are cleaned up |
| Emails not delivered | SMTP config/port/TLS, capture-only sandbox, or a failed immediate attempt with no retry worker | Run `NODE_ENV=production node scripts/diagnose-email.js`; check `attempts`/`lastError` on recent `auth.verify_email` rows and the `notifications:send` heartbeat (see below) |
| Reset/verification email link points at the wrong host | `CLIENT_URL` is not the deployed frontend | Set `CLIENT_URL` and redeploy |
| Browser requests fail with CORS 403 | Origin is not in `CORS_ORIGINS` (or `CLIENT_URL`) | Add the origin and redeploy |
| Rate limits hit every user at once | `TRUST_PROXY=0` behind a proxy | Set `TRUST_PROXY` to the real proxy count |
| Container task restarts repeatedly | Memory limit or crash loop | Inspect platform task logs; look for unhandled errors/slow queries |
| Slow list endpoints | Missing/unused indexes, large counts, deep pages | Add indexes for filters; cap `limit`; prefer keyset-friendly access patterns |
| Mongo storage growing unexpectedly | Deleted records awaiting purge, audit events, logs | Verify purge/reconcile jobs run; TTL indexes exist |
| Compose MongoDB fails after the MongoDB 7 upgrade | The old `dbdata` volume was created by `mongo:4.2` and is not a supported in-place upgrade path | Dump the old database with the old image, remove the volume, start the new replica set, and restore the dump |

### Verification and password-reset emails not arriving

Auth email is durable outbox work with an immediate first attempt.
`POST /v1/auth/register` (and `POST /v1/auth/send-verification-email`,
forgot-password) inserts a `Notification` row and then claims and sends that
same row before returning the auth response. The request does not wait for a
worker tick, and an SMTP failure never fails the auth request: the row stays
`pending` with `lastError` for the worker to retry. If mail is still not
arriving, check these in order:

1. **Look at the row's attempt state.** A row written by a successful request
   normally moves straight to `sent` with `attempts: 1`. A row that is
   `pending` with `attempts >= 1` and a `lastError` means immediate delivery
   was attempted and failed; a row with `attempts: 0` means the request never
   reached the delivery attempt. Inspect
   `GET /v1/admin/notification-outbox?type=auth.verify_email` for `status`,
   `attempts`, `lastError`, and `nextAttemptAt`.
   Rows whose embedded token is expired, consumed, or otherwise no longer
   usable are marked `skipped` with
   `lastError: Auth link is expired or no longer valid`; they are never
   delivered. Request a fresh link after upgrading.
2. **SMTP accepts the message.** Verify the host/port/credentials
   (`transport.verify` runs at startup and logs a warning on failure). A failed
   attempt stays `pending` until retries are exhausted (then `failed`; use
   `POST /v1/admin/notification-outbox/:id/retry` after fixing SMTP). The SMTP
   connect/greeting/socket timeouts are bounded by `SMTP_CONNECTION_TIMEOUT_MS`,
   `SMTP_GREETING_TIMEOUT_MS`, and `SMTP_SOCKET_TIMEOUT_MS`. The connection
   timeout includes DNS resolution and TLS negotiation; lowering it below the
   30s defaults can make auth mail fail on slower container networks.
3. **The retry worker runs.** With the default
   `WORKER_INPROCESS_ENABLED=true`, the API process starts the same worker
   runtime in-process and runs `notifications:send` every minute. If you set
   that flag to `false`, schedule `node scripts/run-worker.js` every minute on
   the platform (same image, same runtime secrets,
   `NODE_ENV=production`). Without either trigger a failed immediate attempt
   stays `pending`. Inspect `GET /v1/admin/jobs/notifications:send` for
   `lastSuccessAt`/`lastError`.
4. **SMTP actually delivers.** `sandbox.smtp.mailtrap.io` is Mailtrap Email
   Sandbox: it captures messages in the Mailtrap inbox and never forwards them
   to the recipient. Use a live SMTP host plus a verified sending domain and an
   `EMAIL_FROM` on that domain. The sandbox SMTP username/password belongs to
   one inbox; the Mailtrap API token from another account/inbox cannot see them.
   A placeholder `EMAIL_FROM` (for example `@example.com`) or a domain with no
   DNS also fails sender checks.

`NODE_ENV=production node scripts/diagnose-email.js` checks these signals and prints
the recent `auth.verify_email` rows, the worker heartbeat, the sender-domain
DNS, and the SMTP connection. `--send-test=you@example.com` sends a test
message. Verification links are built from `CLIENT_URL` and expire after
`JWT_VERIFY_EMAIL_EXPIRATION_MINUTES` (60 by default), so resend after fixing
delivery rather than retrying an old link.

Useful commands:

```bash
docker compose logs -f node-app
curl -s http://localhost:3000/ready | jq
mongosh "$MONGODB_URL" --eval 'db.deletionbatches.find({status:{$ne:"completed"}}).limit(5)'
mongosh "$MONGODB_URL" --eval 'db.joblocks.find().sort({expiresAt:1}).limit(5)'
```

## Scaling notes

- The HTTP layer is stateless; run at least two replicas on the managed
  container platform behind a load balancer, and size each task deliberately.
- Each instance has its own in-memory rate-limit counters. With multiple instances,
  effective limits multiply; enforce global limits at the edge if they matter.
- Refresh tokens and job locks live in MongoDB, so any instance can handle any
  request.
- Background jobs take cross-process locks but still compete for database load;
  run them off-peak on large datasets.
- Index build time grows with collection size. Run `migrate-indexes` during a
  maintenance window; startup waits for `model.init()` so a slow build delays
  readiness rather than serving degraded queries.
