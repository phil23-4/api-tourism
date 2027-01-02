# Architecture

This document explains how the Zim Tourism API is structured, how a request flows
through it, and the cross-cutting mechanisms (auth, soft deletion, uploads,
background jobs) that every contributor needs to understand. For endpoint details
see [API.md](./API.md); for configuration see [CONFIGURATION.md](./CONFIGURATION.md).

## Contents

- [Purpose and scope](#purpose-and-scope)
- [Runtime overview](#runtime-overview)
- [Layered architecture](#layered-architecture)
- [Directory map](#directory-map)
- [Request lifecycle](#request-lifecycle)
- [Data model](#data-model)
- [Authentication internals](#authentication-internals)
- [Soft delete and restore](#soft-delete-and-restore)
- [File upload pipeline](#file-upload-pipeline)
- [Query layer](#query-layer)
- [Error handling](#error-handling)
- [Observability](#observability)
- [Booking lifecycle](#booking-lifecycle)
- [Payment lifecycle](#payment-lifecycle)
- [Background jobs and locks](#background-jobs-and-locks)
- [Deployment topology](#deployment-topology)
- [Extending the API](#extending-the-api)
- [Design tradeoffs and known gaps](#design-tradeoffs-and-known-gaps)

## Purpose and scope

The service is a RESTful API for Zimbabwe tourism content. It manages:

- **People** — users, roles, profiles, and authentication.
- **Content** — destinations, attractions, and tours with geospatial data and
  Cloudinary-hosted media.
- **Feedback** — one review per user per tour/attraction, with cached ratings.
- **Bookings and payments** — departure capacity, payment intents, webhook-driven
  settlement, refunds, payouts, and an immutable operator ledger.
- **Lifecycle** — soft deletion with owner-initiated, admin-approved restore;
  retention-based purge; append-only audit events.

It is an API-only service: there is no server-rendered frontend. The `src/public`
directory contains historical sample images and is **not** served by Express.

## Runtime overview

```mermaid
flowchart LR
    client[Client] -->|HTTPS| proxy[Managed HTTPS load balancer]
    proxy --> app[Express app]
    app --> mongo[(MongoDB)]
    app --> cloudinary[(Cloudinary)]
    app --> smtp[(SMTP)]
    app --> stripe[(Stripe)]
    app --> paynow[(Paynow)]
    stripe -->|webhook| app
    paynow -->|webhook| app
    cron[Cron / scheduler] -->|node scripts/*.js| mongo
    cron --> cloudinary
```

- One immutable release image runs as stateless containers behind the managed
  load balancer (see [ADR 0001](./adr/0001-production-topology.md)).
- MongoDB is the only persistent store; Cloudinary stores images; SMTP sends
  account emails; Stripe and Paynow process money and call back over signed
  webhooks.
- Maintenance scripts are separate processes run by cron/CI, coordinated with
  MongoDB-backed locks.

## Layered architecture

```mermaid
flowchart TD
    route[routes/v1] -->|validate(auth)| controller[controllers]
    controller --> service[services]
    service --> model[models]
    model --> db[(MongoDB)]
    service --> upload[upload.service] --> cloudinary[(Cloudinary)]
    service --> mail[email.service] --> smtp[(SMTP)]
    service --> payments[payments/*] --> gateway[(Stripe / Paynow)]
```

Architectural conventions (legacy exceptions are called out):

1. **Routes never touch Mongoose directly.** A route wires middleware and a
   controller; queries live in services or models.
2. **Controllers orchestrate, services decide.** Controllers translate HTTP to
   calls and back; business rules (ownership, uniqueness, cascades) live in
   services. A few legacy controller paths (review lookup, attraction category
   listing) query models directly — avoid adding more.
3. **Validation runs before controllers.** Every input-accepting mutating route
   attaches a Joi schema (`validate(...)`) covering `params`, `query`, and `body`.
   Data reaching a controller is already stripped and type-converted. Routes with
   no input (such as `send-verification-email`) only require authentication.
4. **Errors are normally thrown, not sent.** Controllers wrap handlers in
   `catchAsync` and forward errors to the central error middleware. One legacy
   branch (`createTour` with no attraction) still sends a `400` directly.
5. **Responses are JSON.** The only exception is `204 No Content`.

## Directory map

```text
src/
├── app.js                 # Express app: middleware, routes, error handling (exported for tests)
├── index.js               # Process entry: DB connect/retry, index init, listen, graceful shutdown
├── config/
│   ├── config.js          # dotenv + Joi env validation; exports typed config
│   ├── roles.js           # Role → rights map (single source of authorization truth)
│   ├── tokens.js          # Token type constants
│   ├── passport.js        # JWT strategy (signature, type, password freshness)
│   ├── logger.js          # Winston logger
│   ├── morgan.js          # Request logging + URL redaction
│   └── cloudinary.config.js
├── controllers/           # HTTP adapters; one per resource
├── docs/                  # OpenAPI fragments consumed by swagger-jsdoc
├── middlewares/
│   ├── auth.js            # JWT authentication + rights check
│   ├── validate.js        # Joi validation (stripUnknown, abortEarly: false)
│   ├── parseJsonFields.js # Decode JSON strings in multipart forms
│   ├── upload.js          # Commit uploaded buffers after validation succeeds
│   ├── rateLimiter.js     # Production-only limiters
│   ├── requestId.js       # X-Request-Id generation
│   └── error.js           # errorConverter + errorHandler
├── models/                # Mongoose schemas, indexes, virtuals
│   └── plugins/           # toJSON, paginate, softDelete
├── routes/v1/             # Express routers, OpenAPI annotations, mounting
├── services/              # Business logic, external integrations, soft-delete engine
├── utils/                 # ApiError, catchAsync, retry, health, multer, jobLock, …
└── public/assets/img/     # Historical sample images (not served)
scripts/                   # Seeder, purge, reconciliation, migrations, backfills
tests/                     # Jest unit + integration suites, fixtures, test DB guard
patches/                   # patch-package patches applied on install
```

## Request lifecycle

A successful `POST /v1/attractions` (multipart) goes through:

1. **`requestId`** assigns or validates `X-Request-Id` and sets the response header.
2. **Security middleware** (`helmet`, `express-mongo-sanitize`, `compression`,
   `cors`) runs globally; request payloads are validated by schemas and
   clients escape rendered output rather than being mutated in place.
3. **Rate limiters** (production only) may reject the request with `429`.
4. **Router** matches `/v1/attractions` and runs, in order:
   - `auth('manageAttractions')` — verifies the JWT and rights.
   - `multipleFiles(...)` — parses multipart into memory buffers (limits enforced).
   - `parseJsonFields([...])` — decodes JSON-encoded text fields.
   - `validate(attractionValidation.createAttraction)` — Joi validation and
     coercion, `stripUnknown: true`.
   - `uploadFiles()` — validates and uploads images to Cloudinary, attaching
     URLs/public IDs; registers cleanup if the request later fails.
   - `createAttraction` — controller.
5. **Controller** assembles the document, sets `createdBy`, calls
   `factoryService.createOne(Attraction, body)`, marks `req.uploadCommitted`, and
   responds `201`.
6. **Model hooks** slugify the name, validate fields, and apply timestamps.
7. On any thrown error, `catchAsync` forwards to `errorConverter`, which
   normalizes Mongo/Joi/native errors into `ApiError`, then `errorHandler`, which
   logs with the request ID and sends `{ code, message }` (plus `stack` in
   development). `uploadFiles` cleans up uncommitted Cloudinary assets.

## Data model

```mermaid
erDiagram
    USER ||--o| PROFILE : has
    USER ||--o{ TOKEN : owns
    USER ||--o{ REVIEW : writes
    DESTINATION ||--o{ ATTRACTION : contains
    ATTRACTION ||--o{ TOUR : offers
    ATTRACTION ||--o{ REVIEW : receives
    TOUR ||--o{ REVIEW : receives
    USER }o--o{ TOUR : guides
    USER ||--o{ AUDIT_EVENT : acts_in
    DELETION_BATCH ||--o{ AUDIT_EVENT : groups
    USER ||--o{ RESTORE_REQUEST : files
    USER ||--o{ JOB_LOCK : owns
    USER ||--o{ BOOKING : makes
    TOUR ||--o{ BOOKING : receives
    BOOKING ||--o{ PAYMENT : paid_by
    PAYMENT ||--o{ REFUND : refunded_by
    PAYMENT ||--o{ LEDGER_ENTRY : records
    USER ||--o{ PAYOUT : receives
    PAYMENT ||--o{ WEBHOOK_EVENT : triggers
```

| Collection | Purpose | Notable fields and indexes |
| --- | --- | --- |
| `users` | Accounts and roles | `username` unique, `email` unique/indexed, `password` hashed (bcrypt, configured cost ≥10), `role` (`user`/`guide`/`leadGuide`/`admin`), `profile` ref, `isEmailVerified`, `pendingEmail`/`pendingEmailRequestedAt`/`pendingEmailExpiresAt`, `active` (private), soft-delete fields |
| `profiles` | Personal/contact data | `user` unique ref, `personal_info`, `contact_details`, `emergency_contacts`, `photo`, `profile_status` (private), soft-delete fields |
| `rate_limit_counters` | Shared fixed-window counters for express-rate-limit middleware | hashed `key` unique, `hits`, `resetAt` TTL index |
| `auth_throttles` | Per-account/IP exponential auth abuse state | hashed `key`, `scope`, `failures`, `blockedUntil`, TTL `expiresAt`; unique `{scope,key}` |
| `tokens` | Refresh sessions plus reset/verify/restore tokens | `token` indexed, `type`, `expires` with TTL index, `blacklisted`, session `userAgent`/`ipAddress`/`lastUsedAt`, and bounded `rotatedTokens` token-hash/rotation-time history indexed by hash (the token `_id` is the `sid` claim on access and refresh JWTs) |
| `destinations` | Top-level places | `name` unique, `slug` indexed, `location` 2dsphere, `cover`, `keywords`, soft-delete fields |
| `attractions` | Places within destinations | `attractionName` unique, `slug` indexed, `location` 2dsphere, `highlightSpots`, images, `destination` ref |
| `tours` | Guided experiences | `name` unique, `slug`, `price` + `ratingsAverage` compound index, `location` 2dsphere, `locations`, `guides` refs, `attraction` ref, `secretTour` (private/select false) |
| `reviews` | Ratings | One active review per user/tour and user/attraction via partial unique indexes (`deletedAt: null`), `authorSnapshot`, moderation `status` (`published`/`flagged`/`hidden`), `reportedCount`, soft-delete fields |
| `review_reports` | Review moderation queue | unique `{review,reporter}`, `reason`, `status` (`pending`/`resolved`/`dismissed`), resolver fields |
| `deletion_batches` | One row per delete operation | `batchId` unique, `status` (`in_progress`/`completed`/`failed`), root resource, actor |
| `restore_requests` | Restore workflow | Partial unique index on pending (`resourceType`, `resourceId`), `status`, `requestedBy`, `decidedBy` |
| `audit_events` | Append-only trail | `action`, `resourceType`, `resourceId`, `batchId`, `expireAt` TTL index |
| `job_locks` | Cross-process job locks | `key` unique, `expiresAt` TTL index |
| `jobheartbeats` | Last successful/failed maintenance job | `name` unique, `lastSuccessAt`, `lastErrorAt` |
| `schemamigrations` | Applied tracked schema migrations | `name` unique, SHA-256 `checksum`, `appliedAt`, `durationMs`, `executedBy` |
| `consentrecords` | Per-user/purpose marketing consent state and history | unique `{user, purpose}`, `status`, `policyVersion`, `source`, `grantedAt`/`withdrawnAt`, append-only `history` |
| `privacyrequests` | DSAR access and erasure request records | `user`, `type` (`access`/`erasure`), `status`, `requestedAt`, `dueAt`, `decision`, `processedBy`, `outcome`, TTL `expireAt`; one pending erasure per user |
| `legaldocuments` | Versioned legal/policy content registry | unique `{kind, version}`; partial unique `{kind}` where `status: "published"` (at most one current version); `effectiveAt`, `publishedAt`, `status` (`draft`/`published`/`retired`), `bodyMarkdown`, optional `data`, SHA-256 `checksum`, publisher/retirer ids; published versions are immutable |
| `platformsettings` | Singleton platform identity/contact settings for placeholder resolution | keyed `platform`; legal/trading name, website, support WhatsApp/email, DPO contact, `Africa/Harare` business-hours schedule, authorised signatory; no secrets |
| `policyacceptances` | Append-only acceptance evidence | unique `{subjectKey, kind, version}`; `checksum`, `context`, `subjectType` (`user`/`operator`/`guest_contact`), user/operator/guest subject, server `acceptedAt`, `source`, minimal evidence |
| `idempotency_keys` | Replayable mutation responses | compound unique `{user,key}`, `requestHash`, `state` (`processing`/`completed`/`retryable`), TTL `expiresAt`; processing records are never auto-reclaimed to rerun an unknown outcome |
| `bookings` | Tour reservations | user/tour ids, departure date, party size, minor-unit price snapshot, currency, status, hold expiry; actor-scoped idempotency key partial unique index |
| `tour_departures` | Per-date capacity ledger | unique `{tour,date}`, `capacity`, `remaining` |
| `notifications` | Durable email outbox | unique `dedupeKey`, `status`, `attempts`, `nextAttemptAt`, stale-lock recovery |
| `unsubscribe_tokens` | Single-use unsubscribe confirmations | keyed by the signed token's ObjectId `jti`, `user`, `scope`, `usedAt`, TTL `expiresAt` |
| `export_jobs` | Async export requests and outputs | status, requester, filters, GridFS `fileId`, row/checksum metadata; `leaseOwner`/`leaseExpiresAt`/`attempts` for per-job worker leases; actor-scoped idempotency key |
| `payments` | Booking payment attempts | provider/method/status, minor-unit amount, provider ids, poll/redirect URLs, one active payment per booking (partial unique index), actor-scoped idempotency key |
| `refunds` | Refund requests | payment/booking, amount, status, trigger, provider refund id, actor-scoped idempotency key |
| `payouts` | Guide/operator payouts | recipient, amount, provider, transfer id, status, actor-scoped idempotency key |
| `payout_accounts` | Stripe Connect Express onboarding | unique `{user,provider}`, `providerAccountId`, onboarding/requirements state |
| `ledger_entries` | Immutable money movements | unique `dedupeKey`, `type`, `direction`, amount/currency, payment/refund/payout refs |
| `webhook_events` | Provider callback log | unique `{provider,eventId}`, status, attempts, TTL `expireAt` |

Model conventions:

- `toJSON` removes `__v`, `createdAt`, `updatedAt`, and every path marked
  `private: true` (passwords, `active`, `profile_status`, soft-delete metadata),
  and replaces `_id` with `id`.
- `softDelete` adds `deletedAt`, `deletedBy`, `deletionBatchId`,
  `deletionParent`, `deletionReason`, `restoredAt`, `restoredBy`, `purgedAt`,
  the purge claim fields (`purgeClaimToken`, `purgeClaimedAt`,
  `purgeClaimExpiresAt`), `createdBy`, and registers query middleware that injects
  `{ deletedAt: null }` unless `includeDeleted` is set.
- Domain hooks add extra default scoping: users exclude `active: false`; tours
  exclude `secretTour: true`; profiles exclude `profile_status: false`.
- Users populate `profile` on every find; tours populate `guides`; attractions
  populate `destination` (name only). Virtual populations expose `reviews`,
  `tours`, and `includesAttraction`.
- Privacy requests are self-scoped for users; `privacy.read`/`privacy.manage`
  govern the operator queue. Access exports are allow-listed per subject and
  never serialize credentials or other users' records. Approved erasure runs
  the normal deletion guards with immediate purge/anonymization and then
  removes non-retained personal data. See [PRIVACY.md](./PRIVACY.md).

## Authentication internals

- **Passwords** are bcrypt-hashed (configured cost, minimum 10) in a `pre('save')` hook when modified;
  `password` is `private` so it never serializes.
- **Access tokens** carry `sub`, `type: "access"`, `jti`, `iat`, `exp`, and
  `pwdAt` (the user's `passwordChangedAt` in milliseconds).
- **Refresh/reset/verify/restore tokens** are JWTs stored in the `tokens`
  collection (refresh tokens only for auth sessions); reset/verify/restore tokens
  are single-use and deleted on consumption.
- **Passport** validates signature (`HS256`), optional issuer/audience, token
  type, and that `pwdAt` matches the user's current `passwordChangedAt`. Legacy
  tokens without `pwdAt` fall back to `iat` vs `passwordChangedAt`.
- **Password changes/resets** revoke all refresh tokens and invalidate older
  access tokens without a denylist.
- **Deactivated or deleted users** fail authentication because the user lookup is
  scoped to active, non-deleted records.
- **Authorization** is an effective-rights check in `middlewares/auth.js`
  against the union of built-in role defaults, stored granular permissions, and
  legacy rights resolved by `role.service.js`. Routes with a `:userId` parameter
  additionally let a caller through for their own ID; ownership is then enforced
  by controllers/services. The same union is used by `authorize()`, role grant
  and manage comparisons, and `GET /v1/users/me/permissions`; role assignment
  never exceeds the actor's effective rights. The built-in `admin` role is the
  union of both catalogues.
- **Email changes** never write the canonical `email` directly. The authenticated
  user (or an admin using `manageUsers` plus their own password/MFA) requests a
  pending address; the signed, single-use `emailChange` token is bound to that
  address and is sent only there. A tokenless notice goes to the current address.
  Confirmation atomically consumes the token, promotes `pendingEmail` to `email`,
  marks it verified, clears pending fields, deletes old verification/reset and
  email-change tokens, and revokes other refresh sessions. `PATCH
  /v1/users/:userId` rejects any actual email change.
- **Credential abuse controls:** password login, MFA challenge creation and
  verification, forgot-password and verification resend use persistent
  `AuthThrottle` state (hashed account/IP keys) with exponential backoff. This
  is separate from the shared Mongo-backed express-rate-limit counters and
  persists across processes and new MFA challenges. Auth emails are persisted
  to the `Notification` outbox and attempted immediately; the worker owns any
  retries, so SMTP failure still does not fail the auth request.
- **Password storage:** bcrypt with configured cost (default 10, minimum 10),
  exact 72-byte input limit enforced before hashing, and a dummy bcrypt compare
  for unknown accounts to avoid account-existence timing leaks.
- **Login rule:** unverified accounts may log in; verification is not a login
  gate. Password-reset token generation refuses unverified accounts, and
  forgot-password/admin-reset sends a verification link instead of a reset link
  to unverified addresses.
- **Token storage** is required for refresh tokens so that logout and password
  changes can revoke sessions. Access tokens carry `sid` and are checked against
  the live session row on every request, so they are not stateless.
- **Refresh rotation** creates a session row only at login/MFA completion.
  Refresh atomically claims the existing row by its current token plus
  user/type/expiry/blacklist predicates and never upserts, so logout or an admin
  revoke cannot be undone by a racing refresh. A bounded `rotatedTokens` hash
  history plus `JWT_REFRESH_ROTATION_GRACE_SECONDS` separates a simultaneous
  refresh loser (401, no revocation) from actual replay after the grace window
  (revokes only that session family).

## Soft delete and restore

Soft deletion is the default for all content and users. Nothing is removed
physically until a purge job (or admin action) runs after the retention period.

### Deletion

`DELETE` routes call `softDeleteService.deleteResource`. Each deletion:

1. Opens a `DeletionBatch` (`batchId`, root resource, actor, reason, request ID).
2. Computes a cascade using the domain graph:
   - destination → its attractions → their tours → related reviews
   - attraction → its tours → related reviews
   - tour → its reviews
   - review → itself
   - user → profile (and reviews are retained, not deleted)
3. Marks children before parents (`deletedAt`, `deletedBy`, `deletionBatchId`,
   `deletionParent`, `deletionReason`), with `updateOne({ deletedAt: null })` so a
   retry is idempotent.
4. Updates side effects:
   - user: `active: false`, deletes their tokens, unsets `user.profile`, snapshots
     `authorSnapshot.username` onto their reviews.
   - profile: `profile_status: false`, unsets the user's `profile` link.
5. Recalculates rating caches for affected reviews.
6. Writes `content.deleted` / `user.deleted` audit events with the batch ID.
7. Marks the batch `completed`, or `failed` with a truncated error message.

The response is normally `204` with `X-Deletion-Batch-Id`; review deletion returns
`200` with a message. Deleted records disappear from
queries, aggregations, geo results, and virtual populations because the
soft-delete plugin injects `deletedAt: null`. Review uniqueness applies only to
active reviews (`deletedAt: null`); other unique keys remain reserved until
purge. The review migration creates the active-only indexes before dropping the
legacy all-document `user_1_tour_1`/`user_1_attraction_1` indexes.

### Restore

Restore is owner-initiated and admin-approved:

1. An owner (or admin) calls `POST /v1/restore-requests` with a reason. The record
   must exist and be deleted, not purged, and must not already have a pending
   request (`409`).
2. An admin lists pending requests and approves/rejects with
   `PATCH /v1/restore-requests/:requestId`. An admin cannot approve their own
   request (four-eyes rule), and a parent resource must be restored first
   (destination before attraction, attraction before tour, user before profile,
   target before review).
3. Approval is a conditional pending→decided transition in the same MongoDB
   transaction as the whole-batch restore: `deletedAt` is cleared,
   `restoredAt`/`restoredBy` set, `active`/`profile_status` re-enabled, the
   user↔profile link re-established, and `content.restored` audit events written.
   A request that is not pending, a lost purge claim race, a missing active
   parent, or an active review duplicate rolls the decision back. Two reviewers
   cannot both decide. Cancellation is also a conditional pending transition.
4. Review conflict is checked explicitly on active reviews only and returns
   `REVIEW_RESTORE_CONFLICT` (not a raw duplicate-key error).
5. Cancellation (`DELETE /v1/restore-requests/:requestId`) only affects pending
   requests and is allowed for the requester or an admin.

Account self-restore uses a signed email token: `POST /v1/auth/restore-account`
issues a single-use `restoreAccount` token to the deleted account's email;
`POST /v1/auth/restore-account/confirm` verifies it and creates the same pending
request. The admin still approves it.

### Purge and retention

- `DELETED_RETENTION_DAYS` (default 90) controls how long deleted records are
  recoverable.
- Purge (`DELETE /v1/restore-requests/purge/:resourceType/:id` or
  `scripts/purge-deleted.js`) requires the retention period to have elapsed and no
  pending restore request. It atomically claims the whole batch with a short
  `purgeClaimToken` lease, re-checks pending restore requests after claiming, and
  conditions every hard delete on the claim plus `deletedAt != null` and
  `purgedAt == null`. Restore rejects active claims and rolls back on a lost
  claim, so restore and purge cannot both win. It also removes Cloudinary assets
  and writes `content.purged`.
- A user who has reviews is **anonymized rather than deleted**: their reviews are
  kept (`user.anonymized`), `authorSnapshot` preserves the display name, and the
  `purgedAt` marker blocks future restores. A user with no reviews is purged
  completely.
- `AUDIT_RETENTION_DAYS` (default 365) controls audit TTL independently.

### Failure recovery

Non-transactional cascades can be interrupted. Every batch records status:

- `completed` — safe to ignore.
- `failed` — retried by `scripts/reconcile-soft-deletes.js`.
- `in_progress` older than 5 minutes — treated as stale and retried.

`deleteResource` is idempotent: re-running a batch skips already-deleted records
and completes the batch. Orphaned children (for example, a tour whose attraction
was deleted) are found and re-processed by the reconciliation script.

## File upload pipeline

```mermaid
sequenceDiagram
    participant C as Client
    participant M as Multer memory
    participant J as Joi
    participant U as uploadFiles
    participant S as Sharp
    participant CL as Cloudinary
    participant H as Controller

    C->>M: multipart/form-data
    M->>J: buffers + text fields
    J->>U: validated body
    U->>S: decode & validate dimensions
    S-->>U: metadata
    U->>CL: upload_stream (folder, transformation)
    CL-->>U: url + publicId
    U->>H: req.files filled
    H->>H: attach URLs, persist document
    H->>U: req.uploadCommitted = true
```

Design points:

- Files are held in memory (no temp files), capped at **5 MB per file** and
  **9 files per request**.
- MIME type is checked first, then Sharp decodes the bytes, confirms the format
  (`jpeg`, `png`, `gif`, `webp`), reads dimensions, and rejects images above 50
  megapixels. Client-declared MIME types are never trusted alone.
- `uploadFiles()` runs **after** Joi validation so invalid requests never reach
  Cloudinary. It records the uploaded assets on the request and sets
  `req.uploadCommitted = false`; `catchAsync` destroys those assets if the
  controller throws before setting `req.uploadCommitted = true`.
- Replacing an image on update calls
  `uploadService.removeReplacedAssets(existing, updated)`, which diffs public IDs
  and deletes orphaned assets.
- Transformations: covers are limited to 2000×1333, profile photos are 500×500
  face-cropped. `fetch_format: auto` and `quality: auto` are applied.
- Attraction highlight images are positional: `highlightImages[i]` is assigned to
  `highlightSpots[i]`; mismatched counts are rejected with `400`.
- Cloudinary credentials (`CLOUD_NAME`, `CLOUD_API_KEY`, `CLOUD_API_SECRET`) are
  required for any upload route. `CLOUD_PROJECT` is declared but unused.

## Query layer

- **Pagination plugin** provides `Model.paginate(filter, options)`:
  - `sortBy` accepts `field:asc|desc`, comma-separated; defaults to `createdAt`.
  - `limit` defaults to 10; `page` defaults to 1.
  - Returns `{ results, page, limit, totalPages, totalResults }`.
  - `countDocuments` respects soft-delete/domain middleware, so counts match
    visible results.
- **Filtering** is whitelisted per endpoint with `pick(req.query, [...])`, so
  unknown parameters never reach Mongoose. Joi validation strips unknown query
  keys too.
- **Range filters**: `applyRangeFilter` converts `{ gte, lte }` objects into
  `$gte`/`$lte` for `ratingsAverage`.
- **Geo queries** are in `distance.service.js`:
  - `getPlacesWithin` uses `$geoWithin` + `$centerSphere` (radius converted from
    km/mi).
  - `getDistances` uses `$geoNear`, projects `distance` and `name`, and applies a
    match filter (soft-deleted and secret tours excluded).
  - GeoJSON is `[lng, lat]`; URL input is `lat,lng`.
- **Indexes** are built and awaited at startup (`model.init()`), so the API does
  not serve traffic with missing unique/2dsphere/TTL indexes. `scripts/migrate-indexes.js`
  handles legacy index cleanup and refuses to run with duplicate reviews.

## Error handling

- `catchAsync(fn)` wraps async controllers, so rejected promises reach Express.
- `errorConverter` normalizes:
  - duplicate key (`code 11000`) → `409 Duplicate field value`
  - Mongoose `ValidationError` → `400` with the Mongoose message
  - `CastError` → `400 Invalid <path>`
  - other Mongoose errors → `400`
  - `ApiError` → unchanged
  - anything else → `500` (message hidden in production for non-operational errors)
- `errorHandler` logs with request ID, method, redacted path, and status
  (`error` for 5xx, `warn` otherwise), then sends
  `{ code, errorCode, message }` and, only in development, `stack`.
- Validation errors aggregate all Joi messages (`abortEarly: false`) joined by
  `, `.
- Mongoose `runValidators` is enabled on `findByIdAndUpdate` updates so schema
  rules hold on partial updates.

## Observability

- **Request IDs**: `X-Request-Id` is generated (UUID) when absent or unsafe and is
  echoed on every response, exposed via CORS, included in logs and health output.
- **HTTP logs**: Morgan logs method, URL (with sensitive query params and public
  invoice capability paths redacted), status, response time, and request ID.
- **Application logs**: Winston with levels `error`, `warn`, `info`, `http`,
  `verbose`, `debug`; all levels in development, `info`+ in production. An
  async request context adds `requestId` to logs emitted while handling a
  request; worker/background logs have no request ID. The managed container
  platform captures stdout/stderr and enforces bounded log retention.
- **Health probes**: `/health` is process liveness (no DB check); `/ready`
  checks Mongo connectivity plus `ping` and is the separate probe for traffic
  admission. Each `/metrics` scrape also re-measures and sets
  `zim_tourism_database_ready`; Docker's `HEALTHCHECK` uses `/health`.
- **Metrics**: `GET /metrics` is opt-in via `METRICS_ENABLED`; in production it
  requires a bearer `METRICS_TOKEN` and returns `404` when disabled. HTTP counters
  and latency histograms use Express route patterns, not raw IDs, so cardinality
  stays bounded. Worker backlog/dead-letter/expected-interval, payment unknown
  state, reconciliation exception, webhook failure, notification failure, and
  scrape-time DB readiness gauges feed the worker/operational alerts.
- **Tracing**: OpenTelemetry traces are opt-in via `OTEL_ENABLED` or a
  `SENTRY_DSN`; incoming HTTP and MongoDB calls are instrumented, with
  health/readiness/metrics probes excluded. The OTLP/HTTP exporter and sampling
  ratio are configurable, and Sentry receives the same spans through its OTLP
  trace endpoint when a DSN is set.
- **Errors and logs**: Sentry is opt-in via `SENTRY_DSN`; only 5xx failures are
  captured, tagged with request ID, method, path, status, and release. The same
  DSN also links errors to OpenTelemetry traces and forwards Winston logs to
  Sentry Logs.
- **Job freshness**: `purge-deleted`, `reconcile-soft-deletes` and
  `expire-booking-holds` write a
  `JobHeartbeat` on success or failure. `/metrics` exposes the last-success
  timestamp so Prometheus can alert on stale jobs.
- **SLOs**: Prometheus rules and the Grafana dashboard live in
  [monitoring/](../monitoring/README.md).
- **Audit trail**: all delete/restore/purge/anonymize actions are recorded with
  actor, role, reason, batch, and request ID, readable by admins at
  `/v1/audit-events`.
- **Graceful shutdown**: SIGTERM/SIGINT stop accepting connections, close idle
  connections, disconnect Mongo, and force-exit after `SHUTDOWN_TIMEOUT_MS`.
  The platform stop grace period must exceed that timeout.

## API contract artifacts

- `docs/openapi.json` is generated from the route annotations and
  `src/docs/*.yml`, served at `/v1/openapi.json` and `/v2/openapi.json`, and
  checked by CI for drift.
- `sdk/schema.d.ts`, `sdk/client.ts`, and `sdk/index.ts` are generated from the
  OpenAPI document by `scripts/generate-sdk.js`; they provide TypeScript types
  and a dependency-free typed fetch client. `yarn sdk:typecheck` type-checks the
  generated client in CI.
- `/v2` mounts the same routes behind `src/middlewares/v2Envelope.js`, which
  normalizes JSON success responses to `{ status: 'success', data, meta? }` and
  errors to `{ status: 'fail' | 'error', error: { code, message, details? } }`.
  `/v1` keeps its historical per-controller shapes.
- Large list endpoints support opt-in keyset pagination (`pagination=cursor`,
  then `cursor=<opaque>`), implemented in `src/utils/cursor.js` and the
  `paginate` model plugin; offset pagination remains the default.
- Error responses carry a stable `errorCode` such as `VALIDATION_ERROR`,
  `NOT_FOUND`, `DUPLICATE_KEY`, or `IDEMPOTENCY_KEY_REUSED` in addition to the
  numeric `code`.
- `Idempotency-Key` is accepted on the authenticated mutation routes using the
  shared middleware. The `idempotency_keys` collection stores a request hash and
  completed response for 24 hours; mismatched reuse returns `409` and a
  concurrent request returns `IDEMPOTENCY_IN_PROGRESS`. Unknown processing
  outcomes are never auto-rerun, 204 responses are retained, and a completion
  persistence failure returns `IDEMPOTENCY_COMPLETION_FAILED`. Core creates and
  resends also persist actor-scoped domain keys (booking/review/payment/refund/
  payout/export unique indexes; keys are stored as SHA-256 digests; template
  resend stable notification dedupe key).

## Booking lifecycle

1. `POST /v1/bookings` rejects departure dates before today in the explicit
   product timezone `Africa/Harare`, verifies the date is one of the tour's
   `startDates`, and checks the party fits `maxGroupSize`.
2. The service lazily creates a `TourDeparture` for the date and atomically
   decrements `remaining` only when enough places exist. Capacity reservation
   and pending-booking creation share a MongoDB transaction; a failed later
   creation step compensates transactionally by returning the reserved places.
3. The booking snapshots `unitPriceMinor`, `totalPriceMinor`, `currency`, and the
   cancellation policy. Tour prices remain major-unit numbers for compatibility;
   bookings are minor-unit ledgers.
4. The booking starts `pending` with `holdExpiresAt`. The
   `bookings:expire-holds` job conditionally claims expired holds and releases
   capacity in the same transaction.
5. `confirm`, `complete`, `cancel`, and `no-show` use the transition table in
   `src/config/bookingState.js` and conditional state claims. Cancellation and
   expiry set `capacityReleasedAt` in the claim so a party's places are returned
   at most once. Payment success recomputes totals from stored payments and
   applies conditional updates without overwriting a concurrent transition. A
   successful payment confirms a pending booking and clears its hold.
6. `bookings:check-capacity` compares each departure with the places reconstructed
   from capacity-holding bookings and reports drift.
7. `GET /v1/bookings/availability/:tourId` exposes the departure ledger publicly.

## Payment lifecycle

1. `POST /v1/payments` validates that the caller owns a payable booking and that
   one payment is not already active. One active payment per booking is enforced
   by a partial unique index on `payments`.
2. The provider adapter creates a Stripe PaymentIntent (automatic or manual
   capture) or a Paynow transaction. Stripe returns a client secret; Paynow
   returns a browser URL and a poll URL. The booking hold is extended while the
   payment is in flight.
3. Stripe calls `/v1/webhooks/stripe`; Paynow posts to `/v1/webhooks/paynow`.
   Both routes mount **before** the JSON parser so the provider signature/hash is
   verified over the exact raw bytes.
4. `WebhookEvent` stores `(provider, eventId)` with a unique index. A duplicate
   delivery is acknowledged without re-applying the effect; failed events are
   marked failed so a retry can re-process them.
5. `markPaymentSucceeded` atomically moves a payment from a non-terminal state to
   `succeeded`, writes a `charge` ledger entry, and confirms the booking (or
   queues a refund if the booking was already cancelled). Refund and cancel
   transitions likewise use atomic state guards and deduplicated ledger keys.
6. A provider timeout, connection loss, or 5xx after a request may have been
   accepted keeps the local Payment/Refund active in
   `requires_reconciliation`. Its local record and provider idempotency key are
   persisted before the call, so a retry or reconciliation reuses them instead
   of creating a second provider operation.
7. `POST /v1/payments/:id/sync` and `scripts/reconcile-payments.js` retrieve the
   provider state for stale in-flight, failed, cancelled, and unknown payments
   and refunds within the lookback window. Refunds with a known provider id are
   retrieved; an unknown Stripe initiation/refund is retried with its original
   idempotency key. The job holds a `JobLock` and writes a `JobHeartbeat`, so
   re-runs are safe.
8. Refunds are capped by the payment amount and, for cancellations, by the
   snapshotted policy applied to combined cash and gift-card tender. Gift-card
   credit is restored to the original card(s) with a `gift_card_refund` ledger
   entry; only the remaining policy amount is refunded against external
   payments. Stripe refunds execute through the provider; Paynow/local rails
   record a pending manual refund that an operator completes.
9. Stripe dispute events are idempotent by provider dispute id. An open dispute
   holds `Booking.disputeHoldMinor` and blocks payouts for that booking; funds
   withdrawn are debited to the ledger and won/reinstated funds are credited.
   Partial transfer reversals record `Payout.reversedAmountMinor` and restore
   only the newly reversed portion.
10. Gift-card redemption debits the versioned card, creates the card transaction
    and ledger entry, and updates a guarded booking credit in one transaction.
    The route idempotency key is stored as the redemption operation key. A card
    void conditionally claims the version it read, so it cannot overwrite a
    concurrent redemption.
11. Credit-note increments and invoice status claims are conditional, so two
    credit notes cannot exceed the invoice total. Gift-card reversal amounts
    reserve capacity on the order before card debit; the card debit, ledger
    entries, and reversal completion are transactional and resumable.
12. Payouts reserve funds in the creation transaction through a per-currency
    conflict lock, and settlement re-checks availability excluding the payout's
    own reservation. Availability includes provider fees, pending refunds,
    pre-withdrawal dispute holds, gift-card purchase cash, outstanding active
    gift-card balances, and pending/processing payouts. Stripe Connect always
    resolves the recipient's own active, payouts-enabled account and ignores
    any client-supplied `providerAccountId` shortcut.

## Financial integrity and reconciliation

The payment reconciliation job is ledger-key-driven as well as status-driven.
It looks for succeeded payments whose `charge:<paymentId>` entry is missing or
mismatched (regardless of payment age), succeeded refunds missing their
`refund:<refundId>` entry, paid payouts missing `payout:<payoutId>`, gift-card
orders missing `gift_card_purchase:<orderId>`, cards missing
`gift_card_issue:<giftCardId>`, and gift-card transactions missing their redeem
or refund ledger key. It also restores an unqueued gift-card delivery
notification. Missing entries are safe idempotent upserts; mismatches are
reported and counted as failed work rather than silently overwritten.

Imported `SettlementEntry.feeMinor` rows are posted once as `provider_fee`
ledger entries, deduplicated by provider transaction. `ledger.summary` reports
posted provider fees in operating cash and `getPayoutAvailability` deducts
only not-yet-posted imported fees, avoiding double counting. Dispute events
already post idempotent ledger adjustments through the same ledger.

The read-only `financialIntegrityService` (CLI `yarn check:financial-integrity`
and `GET /v1/admin/accounting/integrity`) verifies payment received/refunded
totals, booking paid/due/gift-card credit, gift-card balances and transaction
history, invoice totals/credit notes, ledger dedupe keys, and payout
availability. It returns per-check issue counts and bounded samples; `ok` is
false on any difference. The `financial:integrity` job records the check and
issue counts in the heartbeat. Financial job heartbeats store checked,
succeeded, failed, and stale-work counts; any failed item marks the run failed
and prevents a clean success timestamp.

## Notification outbox

Booking and payment services enqueue notification records after successful state
changes. The outbox row has a stable `dedupeKey` (`booking:<id>:<event>` or
`refund:<id>:succeeded`), so retries and duplicate event delivery cannot create a
second email.

The `notifications:schedule` job enqueues due departure reminders and
post-completion review requests, marking `reminderSentAt` / `reviewRequestedAt`
on the booking so the scheduler does not rescan them.

The `notifications:send` job atomically claims pending rows, renders the
template (email always gets a branded HTML alternative plus plain text), sends
through SMTP, and records `sent`, a backoff retry, or a terminal `failed`
(dead-letter) state. Processing rows older than
`NOTIFICATION_LOCK_TIMEOUT_MINUTES` are returned to `pending` so a crashed worker
does not strand an email. The API only writes the outbox row; SMTP downtime does
not fail booking or payment requests.

Auth mail (`auth.verify_email`, password reset, account restore/existence, and
email change) is the deliberate exception to "only writes the outbox row".
After persisting the row, `authEmailService` claims and delivers that one row
immediately through the same claim/retry state machine, so verification links
do not age while waiting for a worker tick. The row is already durable and
stays `pending` if the attempt fails, so the worker still retries it. The dedupe
key and atomic status claim prevent a double send.

Immediately before any auth email is sent, the delivery path re-checks that the
embedded token is still signed, unexpired, unblacklisted, and present in the
`Token` collection for the same user. If not, the row is marked `skipped`
instead of sending a link that would already be rejected. This prevents a
long-dead outbox backlog from delivering expired links after a deployment.

The shared email layout (`src/services/notifications/emailLayout.js`) uses
presentation tables and inline CSS, the Zim Tourism wordmark, a restrained
green/gold/ivory palette, a responsive 600px shell, and a hidden preheader.
Every template supplies a plain-text alternative. Text-only templates published
through the notification-template admin are wrapped in the same layout; an
authored `html` body is used as stored and interpolated with HTML escaping.

P1-03a/b/c/d cover booking created/confirmed/cancelled/refunded notifications,
departure reminders, review requests, per-user preferences, short-lived
single-use signed unsubscribe confirmation links (GET page, POST confirm), and
opt-in SMS/WhatsApp channels. SMS uses Twilio; WhatsApp uses the Meta
Cloud API. Both providers have deterministic test adapters and are disabled by
default.

Preferences live on the User document but are marked private in JSON. The
worker re-checks the current preference before sending, so an opt-out applies to
queued messages as well as new ones.

## Financial workflows

Booking pricing is snapshotted in minor units. Promotions reduce
`subtotalMinor` into `totalPriceMinor`; `PromoRedemption` reserves a use while a
booking is pending and releases it on an unpaid cancellation. Gift cards are
separate stored-value records with immutable `GiftCardTransaction` rows. A
redemption is part of `amountDueMinor` and is written to the ledger as
`gift_card_redeem`; issuance and voiding write `gift_card_issue` and
`gift_card_void` liability entries. Promotions write a `promo_discount` ledger
entry on the first successful payment.

`DepositSchedule` splits the post-promotion, post-gift-card amount into a
deposit and a balance. Payments carry `purpose` (`deposit`/`balance`) and
`schedule`; successful installments recompute `paidAmountMinor`, then move the
booking through `deposit_paid` to `paid`.

Settlement reports are imported as `SettlementReport` and `SettlementEntry`
documents. A `ReconciliationRun` matches payment/refund/payout rows against
local provider identifiers, amounts, currencies, statuses, and the deduplicated
ledger key. Differences and missing records become
`ReconciliationException` rows that an operator can resolve with an audit trail.

Invoices snapshot the booking subtotal, discount, total, payment and gift-card
credits, and credit notes. Refund creation reserves payment funds and a booking
level policy allocation atomically; completion consumes the reservation, creates
a refund-linked credit note up to the uncredited invoice total, and refreshes
the invoice from net payments and succeeded refunds. The existing async export
registry provides `accounting.ledger`, `accounting.invoices`, and
`accounting.credit-notes`.
The legacy analytics and ledger-summary calculations are intentionally frozen
until the new ledger types' reporting semantics are finalised.

Notification templates are versioned per key/channel/locale. Drafts can be
previewed, then published; publishing archives the previous version so the
resolver always has one active copy. A published template can also queue a
one-off resend through the outbox. Announcements target active users with an
explicit `notificationPreferences.marketing` opt-in, optionally filtered by
role or user IDs. Sending requires an explicit confirmation and a worker queues
one deduplicated email notification per recipient. Cancelling an announcement
skips its still-pending outbox rows.

Media library uploads create a stable `MediaAsset`. `MediaReference` rows link an
asset to a tour/attraction/destination/profile field, and attaching or detaching
keeps the existing embedded `{url, publicId}` content field in sync. Multiple
records may share one asset. Detaching the last reference marks the asset
orphaned; cleanup waits for the configured grace period before deleting the
Cloudinary file, and never deletes an asset with a live reference.

## Background jobs and leases

All scheduled work runs through the single worker runtime in
[ADR 0002](./adr/0002-worker-runtime.md). By default the API process starts it
in-process and runs a cycle immediately after listening and then every minute.
A platform scheduler may instead invoke `node scripts/run-worker.js` once per
minute (`WORKER_INPROCESS_ENABLED=false`). Every trigger selects due jobs from
`JOB_SCHEDULES` and their `JobHeartbeat.lastRunAt`, then runs them sequentially,
under the same per-job MongoDB leases. The same command accepts `--job=<name>`
and `--all`. Legacy per-job scripts are thin compatibility wrappers over the
same runtime, not separate deployment paths.

Registered jobs:

| Job name | Purpose |
| --- | --- |
| `expire-booking-holds` | Expire unpaid holds, release capacity, and restore gift-card credit |
| `notifications:schedule` | Enqueue booking reminders and review requests |
| `notifications:send` | Deliver the durable notification outbox |
| `reconcile-payments` | Reconcile stale payments, refunds, gift-card orders, and ledger keys |
| `operations:process` | Process bulk operations and expire approval requests |
| `exports:process` | Generate exports and clean up expired files |
| `announcements:process` | Queue due announcements and resume interrupted sends |
| `webhooks:reclaim` | Mark webhook processing leases that expired without an outcome as retryable |
| `outbound-webhooks:deliver` | Deliver signed outbound webhook events with retries and dead-lettering |
| `reconcile-soft-deletes` | Retry failed/stale deletion batches and orphaned-child cleanup |
| `purge-deleted` | Purge records past retention |
| `financial:integrity` | Run the read-only financial-integrity report |
| `reconcile-ratings` | Recompute cached Tour and Attraction ratings from reviews |
| `backup:mongodb` | Record the heartbeat of the separate encrypted offsite backup task (not run by the worker) |

Lease semantics: `job_locks` rows are renewable leases with `owner`,
`fencingToken`, `expiresAt`, and `heartbeatAt`. The runtime renews a live lease
while its job runs; expiry or a rejected renewal marks it lost. The job callback
runs in an async-local lease context and a Mongoose write guard makes every
save/update/delete fail with `JOB_LEASE_LOST` after lease loss. Item loops also
check the lease at boundaries. Expired leases can be reclaimed, and the old
owner cannot renew, release, or write. Stale per-item claims (notifications,
exports, bulk operations, announcements, webhook processing, deletion batches)
are recovered before new work is claimed.

Each run records `itemsClaimed`, `itemsSucceeded`, `itemsFailed`,
`itemsRetrying`, `itemsDeadLettered`, and `staleWorkCount`; a failed or
dead-lettered item marks the run failed rather than a clean success. The
`/metrics` registry exposes `zim_tourism_job_backlog_items{job}`,
`zim_tourism_job_dead_letter_items{job}`, and
`zim_tourism_job_expected_interval_seconds{job}` alongside the last-success
timestamp. Prometheus alerts cover missing/stale heartbeats, dead-lettered work,
and backlog growth.

One-off operations such as `scripts/migrate.js` (tracked schema migrations),
`scripts/migrate-indexes.js`, backfills, the capacity check, and the seed
script are not part of the worker schedule. See
[the schema migrations runbook](./OPERATIONS.md#schema-migrations).

## Deployment topology

The only supported production topology is recorded in
[ADR 0001](./adr/0001-production-topology.md).

```mermaid
flowchart TD
    lb[Managed HTTPS load balancer] --> api[Release image: 2+ stateless replicas]
    api --> mongo[(Managed MongoDB replica set: auth, TLS, HA, PITR)]
    api --> cloud[(Cloudinary)]
    api --> smtp[(SMTP)]
    cron[Platform scheduled tasks: same digest] --> mongo
```

- **Production** — digest-pinned non-root Node 26 image on a managed container
  platform, with runtime credentials from the managed secret store and a managed
  MongoDB replica set. Bundled Mongo (`docker-compose.dev.yml`,
  `docker-compose.test.yml`, CI-only `docker-compose.smoke.yml`) is local/test
  only. The production-mode Compose file has no database and requires an explicit
  managed `MONGODB_URL`; it is a smoke harness, not a deployment path.
- **Release** — `Container Security` builds, scans, and publishes the candidate
  digest plus SBOM. The manual `Release` workflow verifies CI/CodeQL/security
  checks for the commit, waits for the reviewed GitHub `production` environment,
  promotes that exact digest to an immutable tag, and records the SBOM and
  manifest. GitHub Actions also runs `CI` (lint, audit, tests, contract drift).
- **Local** — `docker-compose.dev.yml` adds the source mount and local MongoDB
  port; `docker-compose.test.yml` mounts only tests. PM2/plain Node remain
  unsupported legacy local diagnostics.

Startup sequence in `src/index.js`:

1. Validate env (`config.js` fails fast on invalid config).
2. Initialize OpenTelemetry, then Sentry, before Express and Mongoose load, so
   HTTP and MongoDB instrumentation is active and Sentry can link errors and
   logs to the active OpenTelemetry trace.
3. Connect to MongoDB with retries (`MONGODB_CONNECT_RETRIES` × delay).
4. `model.init()` for every model (indexes ready before traffic).
5. `app.listen(PORT)` and, when running under the legacy local PM2 supervisor,
   notify it with `process.send('ready')`.
6. On fatal errors/signals, shutdown the server, Mongoose, tracing, and Sentry
   with a hard timeout.

## Extending the API

Adding a resource end-to-end (for example, `bookings`):

1. **Model** — `src/models/booking.model.js`, apply `toJSON`, `paginate`, and
   `softDelete` plugins, add indexes for filtered/sorted fields, export it from
   `src/models/index.js` (startup `init()` and test cleanup rely on this).
2. **Validation** — `src/validations/booking.validation.js` with separate
   `params`, `query`, and `body` schemas, registered in
   `src/validations/index.js`. Reuse `objectId`, `password`, and `deleteReason`.
3. **Service** — business rules and database access in
   `src/services/booking.service.js`; export from `src/services/index.js`.
   Reuse `factory.service` for generic CRUD and `softDelete.service` for deletes.
4. **Controller** — thin HTTP adapter using `catchAsync`; never query Mongoose
   directly. Export from `src/controllers/index.js`.
5. **Routes** — `src/routes/v1/booking.route.js`, attaching `auth(...rights)`,
   `validate(...)`, upload middleware where needed; mount in
   `src/routes/v1/index.js`. Add a right to `src/config/roles.js`.
6. **OpenAPI** — annotate the route (or add a fragment in `src/docs/`) so
   `/v1/docs` stays accurate.
7. **Tests** — integration tests with Supertest for happy path plus auth-negative
   and validation cases; unit tests for service logic.
8. **Docs** — update [API.md](./API.md), and this file if cross-cutting behavior
   changes.

Checklist for any mutating endpoint:

- [ ] Joi schema covers `params`, `query`, and `body`; `stripUnknown` stays on.
- [ ] `auth(...rights)` uses the least-privileged right.
- [ ] Ownership is checked server-side, not trusted from the body.
- [ ] Soft delete is used instead of `deleteOne`/`remove`.
- [ ] Cascade and rating-cache effects are considered.
- [ ] Uploaded assets are cleaned up on failure and replacement.
- [ ] Audit events are written for lifecycle actions.
- [ ] Swagger and Markdown docs are updated.

## Design tradeoffs and known gaps

- **No transactions for cascades.** Deletion is a sequenced, idempotent set of
  updates recorded in a `DeletionBatch`, with a reconciliation job instead of a
  multi-document transaction. This keeps the API usable on standalone MongoDB but
  means restore is whole-batch only.
- **Denormalized ratings.** `ratingsAverage`/`ratingsQuantity` are cached on tours
  and attractions and recalculated on review changes. New and unrated records
  report `0`, and removing the last review resets the cache to `0/0` rather than
  inventing a rating. Concurrent writes could briefly skew the cache, and
  reconciliation is not automated for rating drift.
- **Response shape inconsistency.** Legacy destinations/users endpoints return raw
  documents while newer ones use `{ status, ... }` envelopes. This is documented
  per endpoint rather than normalized to avoid breaking clients. Two paths also
  break the normal conventions: review deletion returns `200` instead of `204`,
  and tour creation without an attraction sends a `{ status, message }` body.
- **Legacy profile routing.** Profile handlers are mounted both at `/v1/profiles`
  and under `/v1/users`; the root collection routes are effectively unusable
  because they require an ID parameter.
- **Payments are not multi-document transactional.** A payment, its booking
  update, and its ledger entry are separate writes guarded by atomic status
  transitions and deduplicated ledger keys. The reconciliation job repairs
  provider drift; a process crash between writes can still leave a payment
  succeeded while its booking/ledger catches up on the next run.
- **`src/public` is dead weight.** Sample images are committed but never served.
- **Swagger coverage is primary-route only.** The generated OpenAPI document
  (and therefore `/v1/docs`) covers auth, users, profiles, content, restore, and
  audit endpoints, but not every alias or nested variant. [API.md](./API.md)
  remains the full reference and records response nuances.
