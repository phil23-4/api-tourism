# Zim Tourism REST API

A production-minded REST API for Zimbabwe tourism, built with Node.js, Express,
and MongoDB. It manages destinations, attractions, and guided tours — including
geospatial search, Cloudinary media, reviews, and user profiles — plus bookings,
Stripe/Paynow payments, refunds, payouts, and a payment ledger — on top of a
complete account lifecycle with JWT auth, soft deletion, admin-approved restore,
and an append-only audit trail.

[![CI](https://github.com/phil23-4/api-tourism/actions/workflows/ci.yml/badge.svg)](https://github.com/phil23-4/api-tourism/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D26-brightgreen.svg)](package.json)
[![Yarn](https://img.shields.io/badge/yarn-1.22-2c8ebb.svg)](https://classic.yarnpkg.com)

## Documentation

| Document | What it covers |
| --- | --- |
| [docs/API.md](docs/API.md) | Complete endpoint reference: auth, parameters, payloads, status codes, quirks |
| [docs/PRODUCTION_READINESS.md](docs/PRODUCTION_READINESS.md) | Tracked P0 launch gate, P1 product roadmap, and P2/P3 hardening checklist |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Request flow, data model, soft-delete engine, uploads, jobs, extension guide |
| [docs/adr/0001-production-topology.md](docs/adr/0001-production-topology.md) | The single supported production topology: managed MongoDB, secrets, and digest releases |
| [docs/adr/0002-worker-runtime.md](docs/adr/0002-worker-runtime.md) | One leased scheduled-worker runtime for all maintenance jobs |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | Every environment variable, defaults, and validation rules |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Setup, seeding, cron jobs, deployment, runbook, backups |
| [docs/PRIVACY.md](docs/PRIVACY.md) | Consent, DSAR access/erasure, retention schedule, and CDPA compliance mapping |
| [docs/OPERATOR_ONBOARDING_IMPLEMENTATION.md](docs/OPERATOR_ONBOARDING_IMPLEMENTATION.md) | Operator onboarding, legal content, media rights, booking fulfilment, and refund plan |
| [docs/OPERATOR_PHASE_0_IMPLEMENTATION.md](docs/OPERATOR_PHASE_0_IMPLEMENTATION.md) | Phase 0 delivery notes: legal content registry, platform settings, and policy acceptance |
| [docs/legal/README.md](docs/legal/README.md) | Version-controlled legal seed content, placeholder tokens, and publication workflow |
| [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md) | Reviewed auth, upload, CORS, proxy, and production-secret controls |
| [monitoring/README.md](monitoring/README.md) | Metrics, SLOs, Prometheus alerts, and Grafana dashboard |
| [docs/openapi.json](docs/openapi.json) / [sdk/README.md](sdk/README.md) | Generated OpenAPI document, TypeScript types and typed fetch client |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Local workflow, conventions, tests, review checklist |
| [Swagger UI](#api-documentation) | Interactive spec at `/v1/docs` (development only) |

## Features

**Content**
- Destinations, attractions, and tours with slugs, images, and GeoJSON locations.
- "Within radius" and "distance from point" queries for all three resources.
- Attraction categories, top-rated aliases, aggregate statistics, and monthly tour
  plans.
- Bookings with atomic departure capacity, pending holds, a status machine, and
  currency-correct minor-unit price snapshots (`USD`/`ZiG`).
- A durable notification outbox for booking lifecycle, reminders, and review
  requests across email plus opt-in SMS/WhatsApp, with per-user preferences,
  signed unsubscribe links, backoff retries, dead-lettering, and stale-lock
  recovery.
- Stripe PaymentIntents (automatic or manual capture) and Paynow/EcoCash/OneMoney/InnBucks
  payments, with raw-body webhook verification and replay protection.
- Partial/full refunds with cancellation-policy caps, Stripe Connect and local
  operator payouts, and an immutable per-currency payment ledger.
- A lock-protected payment reconciliation job that repairs missed webhooks and
  pending refunds.
- Promotional codes, bearer gift cards with immutable transaction history, and
  deposit/balance payment schedules with snapshotted discounts, credits, and
  installment amounts.
- Provider settlement report imports, reconciliation runs, exception queues, and
  resolution tracking.
- Booking-snapshot invoices and credit notes plus `accounting.ledger`,
  `accounting.invoices`, and `accounting.credit-notes` CSV/JSONL exports.
- Versioned report definitions with server-resolved defaults, a ledger movement
  summary that separates promotional and gift-card movements from operating
  cash, and private saved report views.
- Public gift-card purchase orders with verified Checkout webhook fulfilment,
  idempotent source-order issuance, liability-separated ledger postings, and a
  claim-protected balance lookup; refunds and chargebacks reduce unspent value
  and surface any spent-value shortfall as a finance exception.
- Denormalized rating caches kept in sync whenever reviews change.

**Identity and access**
- JWT access tokens plus rotating, revocable refresh tokens with session listing,
  per-session revocation, and refresh-token reuse detection.
- Email verification, password reset, and change-password flows.
- Role-based authorization (`user`, `guide`, `leadGuide`, `admin`) with
  server-side ownership checks, admin role changes, and admin-triggered
  password resets.
- A self-service effective-permission endpoint backed by the same resolver as
  authorization, plus domain read permissions reserved for operational exports.
- Public support intake with scoped requester access and staff assignment,
  priority, and status workflows.
- Traveller-scoped invoice and credit-note reads with revocable public share
  links, plus a per-recipient announcement inbox with read state.
- One profile per user with photo upload and nested contact/emergency details.
- Review reporting and an admin moderation queue with hide/restore status.
- Admin dashboard summary and activity feed backed by the audit trail.
- A permission-filtered operational overview for approvals, support, webhooks,
  exports, and scheduled-job health, plus a discoverable bulk action catalogue.
- Permission-scoped operational CSV/JSONL exports for bookings, payments,
  payouts, people, and reviews, plus strict UTF-8 CSV settlement imports.
- Stripe Connect Express onboarding for guide/operator payout accounts.
- Admin write workflows for failed notification retries, support-ticket replies,
  retained webhook replays, media asset references and orphan cleanup,
  approval-gated deletion-batch restore/purge, versioned notification templates,
  and consent-filtered scheduled announcements.
- Granular marketing consent records with policy versioning and history,
  self-service DSAR access exports, and an admin-reviewed erasure workflow with
  immediate anonymization/purge and documented financial-record exceptions.

**Lifecycle**
- `DELETE` soft deletes; records stay recoverable for 90 days by default.
- Cascading deletion across destination → attraction → tour → review.
- Owner-initiated, admin-approved restore of whole deletion batches.
- Retention-based purge that removes Cloudinary assets, anonymizing users that
  have reviews so the reviews survive.
- Append-only audit events for content lifecycle, auth, admin, moderation, and
  payout-account actions.

**Operations and quality**
- Joi validation on `params`, `query`, and `body`; unknown fields are stripped.
- Centralized error handling with `{ code, errorCode, message }` responses and
  stable machine-readable error codes.
- Idempotent review, booking, payment, refund, and payout creation with
  `Idempotency-Key`, plus a flat review route and self-resolving profile routes.
- Request IDs, structured logging, security headers, sanitization, CORS,
  compression, and production-only rate limiting.
- Prometheus metrics at a token-protected `/metrics`, OpenTelemetry tracing, and
  optional Sentry error tracking, trace export, and log forwarding with request IDs.
- `/health` and `/ready` probes, MongoDB retry/backoff, graceful shutdown, and
  cross-process job locks.
- Docker and GitHub Actions CI; Jest unit + integration suites.

## Tech stack

| Area | Choice |
| --- | --- |
| Runtime | Node.js 26, CommonJS |
| Framework | Express 4 |
| Database | MongoDB with Mongoose 9 |
| Auth | Passport JWT (`passport-jwt`), bcryptjs |
| Validation | Joi 17 |
| Media | Multer (memory) + Sharp + Cloudinary |
| Email | Nodemailer |
| Docs | swagger-jsdoc + swagger-ui-express |
| Logging | Winston + Morgan |
| Observability | prom-client, OpenTelemetry, Sentry |
| Tests | Jest 30 + Supertest |
| Tooling | ESLint (Airbnb) + Prettier, Husky, lint-staged, patch-package |

## Quick start

**Prerequisites:** Node.js 26, Yarn 1.22, and MongoDB 7+ (local, Docker, or
Atlas). Cloudinary and SMTP are only needed for uploads and emails.

```bash
# 1. Install (also applies patches/ and installs git hooks)
yarn install

# 2. Configure
cp .env.example .env
#    set MONGODB_URL, MONGODB_TEST_URL, JWT_SECRET (yarn dev sets NODE_ENV)

# 3. Start a single-node MongoDB 7 replica set (skip if using Atlas)
docker run --rm -d -p 27017:27017 --name zim-mongo mongo:7 --replSet rs0 --bind_ip_all
docker exec zim-mongo mongosh --quiet \
  --eval 'rs.initiate({_id: "rs0", members: [{_id: 0, host: "127.0.0.1:27017"}]})'

# 4. Optional: load the Zimbabwe demo dataset
NODE_ENV=development yarn seed:zimbabwe

# 5. Run
yarn dev            # http://localhost:3000
                    # Swagger UI: http://localhost:3000/v1/docs
```

Verify the install:

```bash
curl -s http://localhost:3000/health
curl -s http://localhost:3000/ready
```

If you ran the seed, you can log in with an admin account:

```bash
curl -s -X POST http://localhost:3000/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@zimbabwetourism.co.zw","password":"ExploreZim2027!"}'
```

Change the demo password and replace the placeholder images before using seeded
data anywhere real. See [docs/OPERATIONS.md#seed-data](docs/OPERATIONS.md#seed-data).

## Commands

| Command | Purpose |
| --- | --- |
| `yarn dev` | Development server with Nodemon (`NODE_ENV=development`) |
| `yarn start` | Legacy local PM2 supervisor; not a supported production deployment |
| `yarn test` | Full Jest suite (serial, requires `MONGODB_TEST_URL`) |
| `yarn test:watch` | Jest watch mode |
| `yarn coverage` | Coverage report (text, lcov, clover, html) |
| `yarn audit:prod` | Audit production dependencies; fails on unallowlisted critical/high advisories |
| `NODE_ENV=production yarn check:financial-integrity` | Run the read-only financial-integrity report (supports `--json`, `--currency`, `--limit`) |
| `NODE_ENV=production yarn mfa:rotate-encryption` | Re-encrypt stored MFA secrets to the current versioned key and report recovery-code hashes on old keys |
| `yarn password:benchmark` | Measure bcrypt hashing cost against the documented target |
| `yarn lint` / `yarn lint:fix` | ESLint check / auto-fix |
| `yarn prettier` / `yarn prettier:fix` | Prettier check / write |
| `NODE_ENV=development yarn seed:zimbabwe` | Idempotent demo data seed |
| `NODE_ENV=production yarn migrate:indexes` | One-off legacy index migration and repair |
| `NODE_ENV=production yarn migrate:indexes --dry-run` | Preview the DATA-1 active-review index migration |
| `NODE_ENV=production yarn migrate:refunds` | Backfill refund reservations/allocations for existing pending or completed refunds |
| `NODE_ENV=production yarn migrate:fin4` | Backfill gift-card versions/refund defaults and payout-availability locks (supports `--dry-run`) |
| `NODE_ENV=production yarn migrate status` | List tracked schema migrations as pending, applied, modified, or missing |
| `NODE_ENV=production yarn migrate up [--dry-run] [--to <name>]` | Apply tracked schema migrations in filename order (see [schema migrations](docs/OPERATIONS.md#schema-migrations)) |
| `NODE_ENV=production yarn migrate down [--name <name>] [--dry-run]` | Roll back the latest applied tracked migration |
| `NODE_ENV=production yarn worker:run` | Run all due scheduled jobs through one leased worker runtime |
| `NODE_ENV=production node scripts/run-worker.js --all` | Force every registered worker job once |
| `NODE_ENV=production node scripts/run-worker.js --job=<name>` | Run one registered worker job |
| `yarn worker:list` | Print the registered worker job names |
| `NODE_ENV=production node scripts/backfill-created-by.js <adminUserId>` | Assign legacy content ownership |
| `NODE_ENV=production node scripts/backfill-author-snapshots.js` | Backfill review author snapshots |
| `yarn docker:dev` / `yarn docker:test` | Local Compose v2 development/test variants (dev mounts source; test exits with Jest status) |
| `yarn docker:smoke` | CI-style production-mode smoke with an ephemeral DB; not a deployment path |
| `yarn backup:mongodb` | Create an encrypted offsite MongoDB backup archive plus manifest and heartbeat |
| `yarn restore:backup` | Decrypt and restore an encrypted backup into a disposable `*_restore_drill` database, then verify indexes/app readiness/read-write |
| `yarn restore:drill` | Dump a live source into a throwaway database, compare counts/indexes, boot the app, and verify `/ready` plus a representative read/write |
| `yarn validate:staging` | Run the read-only VAL-1 staging probe (health, readiness, headers, metrics, scheduler heartbeats) |
| `yarn validate:staging:evidence` | Emit the VAL-1 evidence template or validate a completed staging evidence record |
| `yarn openapi:generate` / `yarn sdk:generate` | Regenerate `docs/openapi.json` / `sdk/` (`schema.d.ts`, `client.ts`, `index.ts`) |
| `yarn sdk:typecheck` | Type-check the generated SDK (uses root or `infra/` TypeScript) |
| `k6 run loadtest/api.js` | Read/write load test against staging |

Docker commands require Docker Compose v2 (`docker compose`). Bundled MongoDB is
local/test only. The production-mode Compose file has no database; it requires an
explicit managed `MONGODB_URL` and runtime-injected credentials. It is a smoke
harness, not the deployment path.

Standalone scripts load `.env` through `src/config/config.js` outside production,
so they need an explicit `NODE_ENV` (shown above). `yarn dev` sets `development`
and Jest sets `test`. Production never reads a repository `.env`; use the managed
secret store (or mounted `SECRETS_DIR` files). Scheduled jobs use the single
runtime described in [ADR 0002](docs/adr/0002-worker-runtime.md). The API
process starts it in-process by default, so due work (including exports and the
notification outbox) is selected from MongoDB heartbeats and processed every
minute without a separate cron. Set `WORKER_INPROCESS_ENABLED=false` to rely on
a platform scheduler running `node scripts/run-worker.js`; job leases make both
triggers safe. The old per-job scripts are compatibility wrappers only.

## Configuration

Local development/test configuration is loaded from `.env` at the repository root;
production ignores `.env` and instead uses managed-secret-store injection (or
`SECRETS_DIR` files). Validation with Joi always runs at startup. Only a few
variables are required:

```bash
# NODE_ENV is supplied by the run command (yarn dev, yarn test, release platform)
PORT=3000
MONGODB_URL=mongodb://127.0.0.1:27017/zim_tourism?replicaSet=rs0
MONGODB_TEST_URL=mongodb://127.0.0.1:27017/zim_tourism_test?replicaSet=rs0
JWT_SECRET=change-me-to-a-long-random-string
```

Everything else (JWT lifetimes, SMTP, Cloudinary, retention windows, retry
settings) is documented with defaults in
**[docs/CONFIGURATION.md](docs/CONFIGURATION.md)**. Do not commit `.env`.

## API documentation

- **Human reference:** [docs/API.md](docs/API.md) — all endpoints, permissions,
  parameters, response shapes, and known quirks.
- **Interactive spec:** start the server in development and open
  `http://localhost:3000/v1/docs`. The Swagger UI is generated from
  `src/routes/v1/*.js` and `src/docs/*.yml` and is intentionally **not mounted in
  production**.
- **Base URL:** `http://localhost:3000` with the API under `/v1`.
- **Auth:** `Authorization: Bearer <accessToken>` on protected routes.

### Endpoint groups

| Group | Base path | Highlights |
| --- | --- | --- |
| Auth | `/v1/auth` | Register, login, MFA, logout, refresh, sessions, forgot/reset/change password, verify email, account restore |
| Users | `/v1/users` | Admin CRUD, role changes, password resets, session review/revocation, `/me`, own reviews, deactivation |
| Profiles | `/v1/profiles` | One profile per user, owner or admin access, photo upload |
| Destinations | `/v1/destinations` | CRUD, radius and distance queries, cascading delete |
| Attractions | `/v1/attractions` | CRUD, slug lookup, top-5, categories, stats, geo, nested tours/reviews |
| Tours | `/v1/tours` | CRUD, slug lookup, top-5, stats, monthly plan, geo, nested reviews |
| Reviews | `/v1/reviews` (+ nested) | One review per user per target, cached ratings, reporting and admin moderation queue |
| Restore requests | `/v1/restore-requests` | Owner requests, admin decisions, deleted listing, purge |
| Audit events | `/v1/audit-events` | Admin-only append-only trail |
| Admin | `/v1/admin` | Dashboard summary, activity feed, role management, security policy, bulk operations, four-eyes approvals, exports, operational read surfaces, analytics, and write workflows for retries, replies, replays, media, templates, and announcements |
| Finance | `/v1/admin`, `/v1/bookings` | Promo codes, gift cards, deposit schedules, settlement reconciliation, invoices/credit notes, and accounting exports |
| Payout accounts | `/v1/payout-accounts` | Stripe Connect Express onboarding and status sync |
| Health | `/health`, `/ready` | Unversioned liveness and readiness probes |

### Roles at a glance

| Role | Can do |
| --- | --- |
| `user` | Browse public content, read all reviews, create/update/delete their own reviews, manage their profile, deactivate their account |
| `guide` | Everything a user can do for their own profile, plus create tours and reviews — but not read, update, or delete reviews |
| `leadGuide` | Guide capabilities plus the `manageGuides` right (reserved; no routes yet) |
| `admin` | Full user/content management, role changes, password resets, session revocation, review moderation, restore decisions, audit log, purge. Cannot create reviews or edit others' reviews |

The full rights matrix and the self-service rules for `/users/:userId` are in
[docs/API.md#authorization](docs/API.md#authorization).

New administrative routes use granular permissions such as `operations.create`,
`approvals.decide`, and `exports.download`. The permission catalogue lives in
`src/config/permissions.js`; built-in roles are seeded into the `Role`
collection at startup. Custom roles, per-role permission changes, and role
assignment are available through `/v1/admin/roles`; the legacy rights above
remain supported on built-in roles while routes migrate.

Administrators can configure TOTP MFA requirements, an admin IP allowlist,
session lifetimes/idle timeout/concurrent-session limits, and audit retention
through `/v1/admin/security/policy`. When a policy applies, authenticated
requests are gated immediately; MFA enrollment remains reachable at
`/v1/auth/mfa/*`.

## Project structure

```text
.
├── src/
│   ├── app.js              # Express app (exported for tests)
│   ├── index.js            # Process entry: connect, init indexes, listen, shutdown
│   ├── config/             # Env validation, roles, logger, passport, tokens, Cloudinary
│   ├── controllers/        # HTTP adapters per resource
│   ├── docs/               # OpenAPI definitions and YAML fragments
│   ├── middlewares/        # auth, validate, upload, rate limit, request id, errors
│   ├── models/             # Mongoose schemas, indexes, virtuals
│   │   └── plugins/        # toJSON, paginate, softDelete
│   ├── routes/v1/          # Routers, Swagger annotations, mounting
│   ├── services/           # Business logic, integrations, soft-delete engine
│   ├── observability/      # Prometheus metrics, Sentry, OpenTelemetry
│   ├── utils/              # ApiError, catchAsync, retry, health, multer, jobLock
│   └── public/assets/      # Historical sample images (not served)
├── scripts/                # Seed, purge, reconcile, migrations, backfills
├── tests/                  # Jest unit and integration suites, fixtures
├── docs/                   # API, architecture, configuration, operations guides; OpenAPI JSON
├── monitoring/             # Prometheus rules, SLOs, Grafana dashboard
├── loadtest/               # k6 read/write load test
├── sdk/                    # Generated TypeScript API types and typed fetch client
├── patches/                # patch-package patches
└── .github/workflows/      # CI + container security/SBOM workflows
```

## Soft deletion in one paragraph

`DELETE` endpoints mark records with `deletedAt` instead of removing them, and
related records are cascaded in a `DeletionBatch`. Deleted content disappears from
reads, aggregations, and geo queries, while its unique keys stay reserved. The
owner can request restoration and an admin must approve it (a different admin for
admin-owned requests); approved restores cover the whole batch. After
`DELETED_RETENTION_DAYS` (default 90), a purge job — or an admin — can permanently
remove the record, delete its Cloudinary assets, and anonymize deleted users that
have reviews (their reviews are retained). Every action is recorded in
`audit_events`. Full details:
[docs/ARCHITECTURE.md#soft-delete-and-restore](docs/ARCHITECTURE.md#soft-delete-and-restore).

## Testing

```bash
MONGODB_TEST_URL='mongodb://127.0.0.1:27017/zim_tourism_test?replicaSet=rs0' \
  JWT_SECRET=test-secret yarn test
```

- Tests run serially with open-handle detection and wipe the test database between
  cases.
- Jest ignores the repository-root `.env` and points `DOTENV_CONFIG_PATH` at an
  empty fixture, so test settings come from explicit environment variables and
  cannot accidentally use local production configuration.
- Tests require a MongoDB replica set; the transaction harness commits and
  rolls back a multi-document transaction before the integration suite runs.
- The suite refuses to run unless `NODE_ENV=test` and the database name ends with
  `_test` (it falls back to `MONGODB_URL` only when that name is also a test
  database); it can never delete development or production data.
- Integration tests use Supertest against the exported Express app; unit tests
  cover plugins, middlewares, and services.
- CI runs the same command on Node 26 with an initialised MongoDB 7 replica-set
  service.

See [CONTRIBUTING.md#testing](CONTRIBUTING.md#testing) for conventions.

## Deployment

There is **one supported production deployment path**:

- **Runtime:** immutable non-root Node 26 image from `Dockerfile`, deployed as
  stateless replicas behind HTTPS on a managed container platform. The platform
  injects secrets from its managed secret store. Production does not use `.env`,
  PM2, a source mount, or the bundled Compose MongoDB.
- **Database:** managed MongoDB replica set with authentication, TLS, HA, and
  point-in-time recovery (for example a MongoDB Atlas dedicated cluster).
- **Release:** after `CI`, CodeQL, and `Container Security` succeed for a
  `master` commit, dispatch [the Release workflow](.github/workflows/release.yml).
  A reviewer on the GitHub `production` environment approves promotion of the
  already-scanned image digest to an immutable version tag; the release records
  the CycloneDX SBOM, manifest, deploy command, and previous-release rollback
  command. The release re-scans the digest for newly disclosed critical CVEs
  before promotion; never rebuild a branch or pull `latest`.
- **Deploy and rollback:** dispatch [the Deploy workflow](.github/workflows/deploy.yml)
  with a published version. It verifies the release manifest and immutable GHCR
  digest, invokes the production platform deploy hook, and waits for `/health`
  and `/ready`; rollback is the same workflow with the previous published
  version. See the [deployment and rollback runbook](docs/OPERATIONS.md#deploy-or-roll-back-a-published-release).
  Workflow Actions are pinned to full commit SHAs, Dependabot covers Docker base
  images, and Container Security runs daily as well as on push/PR.
- **Local only:** `docker-compose.dev.yml` / `yarn docker:dev` adds a local
  source mount and MongoDB 7 port; `yarn docker:test` mounts only `tests/`; the
  production-mode smoke overlay requires an explicit external database and is
  not a deployment path.

For a Render image-backed staging service with an Atlas M10-class cluster, see
[the Render + Atlas staging setup](docs/RENDER_STAGING_SETUP.md) and dispatch
[the Render staging deploy workflow](.github/workflows/deploy-staging-render.yml).

The full decision is in
[docs/adr/0001-production-topology.md](docs/adr/0001-production-topology.md).
Before rollout: back up MongoDB, run `yarn migrate status` and `yarn migrate up`
(plus the historical `migrate:indexes` / `migrate:fin4` scripts for databases
that predate the tracked framework) as one-off tasks using the release digest,
verify `/ready`, then schedule `purge-deleted` and `reconcile-soft-deletes`.
The [schema-change runbook](docs/OPERATIONS.md#schema-migrations), deployment
checklist, rotation runbook, monitoring, backups, and troubleshooting are in
[docs/OPERATIONS.md](docs/OPERATIONS.md).

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) for setup,
architecture rules, test expectations, and the PR checklist. In short:

1. Branch from `master` with a typed name (`feat/…`, `fix/…`, `docs/…`).
2. Keep changes focused and follow Conventional Commits.
3. Add tests and update the relevant docs/Swagger annotations.
4. Run `yarn lint`, `yarn prettier`, and `yarn test` before opening a PR.

## License

[MIT](LICENSE) © Phillip Francis Chapita
