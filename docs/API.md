# API Reference

Complete reference for the Zim Tourism REST API (v1). The interactive OpenAPI
documentation is served at `/v1/docs` **in development mode only** and is
generated from `src/routes/v1/*.js` and `src/docs/*.yml`.

- [Overview](#overview)
- [Authentication](#authentication)
- [Authorization](#authorization)
- [Conventions](#conventions)
- [Endpoint index](#endpoint-index)
- [Health](#health)
- [Auth endpoints](#auth-endpoints)
- [User endpoints](#user-endpoints)
- [Profile endpoints](#profile-endpoints)
- [Destination endpoints](#destination-endpoints)
- [Attraction endpoints](#attraction-endpoints)
- [Tour endpoints](#tour-endpoints)
- [Booking endpoints](#booking-endpoints)
- [Payment endpoints](#payment-endpoints)
- [Refund endpoints](#refund-endpoints)
- [Payout endpoints](#payout-endpoints)
- [Payout account endpoints](#payout-account-endpoints)
- [Webhook endpoints](#webhook-endpoints)
- [Review endpoints](#review-endpoints)
- [Restore request endpoints](#restore-request-endpoints)
- [Audit event endpoints](#audit-event-endpoints)
- [Admin endpoints](#admin-endpoints)
- [Admin write workflows](#admin-write-workflows)
- [Financial workflow endpoints](#financial-workflow-endpoints)
- [Route mounting and aliases](#route-mounting-and-aliases)
- [Known quirks](#known-quirks)

## Overview

| Item | Value |
| --- | --- |
| Base URL (local) | `http://localhost:3000` |
| API prefix | `/v1` (legacy envelopes) and `/v2` (normalized envelope) |
| Health probes | `/health`, `/ready` (unversioned) |
| API docs | `/v1/docs` (development only); static spec at `/v1/openapi.json` (also served at `/v2/openapi.json`) |
| Default port | `3000` (`PORT`) |
| Request/response format | JSON (`application/json`), multipart for uploads |
| Auth scheme | JWT access token, `Authorization: Bearer <token>` |

All versioned application routes live under `/v1`; `/health` and `/ready` are
unversioned probes. Unknown routes return `404` with the standard error body.
Breaking changes must be introduced under a new version prefix rather than
mutating `/v1`. The same JSON routes are also mounted under `/v2`, which
normalizes every success and error body into one envelope while `/v1` keeps
its historical per-endpoint shapes. Rate limits, authentication and idempotency
behave identically on both prefixes; raw provider callbacks stay at
`/v1/webhooks`.

## OpenAPI artifact

The generated OpenAPI document is committed at `docs/openapi.json` and served at
`GET /v1/openapi.json` (and `GET /v2/openapi.json`). Regenerate with
`yarn openapi:generate && yarn sdk:generate`; CI rejects drift. The generated
SDK lives in `sdk/`: `schema.d.ts` (TypeScript interfaces), `client.ts` (typed
fetch client with one method per operation) and `index.ts` (barrel export).
Run `yarn sdk:typecheck` to type-check the generated client. See
[sdk/README.md](../sdk/README.md) for usage; the client is typed for the `/v1`
responses described by the OpenAPI document.

## Authentication

The API uses short-lived JWT **access tokens** plus rotating **refresh tokens**.
Tokens are signed with `HS256` and `JWT_SECRET`. If `JWT_ISSUER` / `JWT_AUDIENCE`
are set, both claims are required and validated.

### Token lifecycle

1. `POST /v1/auth/register` creates the account and returns a generic `202`. It
   never issues tokens, so its response cannot reveal whether the email was
   already registered. Call `POST /v1/auth/login` with the same credentials to
   obtain tokens:

   ```json
   {
     "user": { "id": "65f...", "username": "Tendai Moyo", "email": "tendai@example.com", "role": "user" },
     "tokens": {
       "access":  { "token": "eyJ...", "expires": "2026-12-11T09:30:00.000Z" },
       "refresh": { "token": "eyJ...", "expires": "2027-01-10T09:00:00.000Z" }
     }
   }
   ```

2. Send the access token on protected routes:

   ```http
   Authorization: Bearer eyJ...
   ```

3. Before the access token expires, exchange the refresh token at
   `POST /v1/auth/refresh-tokens` for a new access/refresh pair. Refresh tokens are
   stored in MongoDB and rotated by atomically claiming the existing session row
   with the presented token plus user/type/expiry predicates; rotation never
   creates or upserts a session row.
4. `POST /v1/auth/logout` deletes the supplied refresh token.
5. Changing or resetting a password deletes the user's refresh tokens. Access
   tokens issued before the change are rejected because every token carries a
   `pwdAt` claim compared with `passwordChangedAt`.

Each login or completed MFA challenge creates a refresh-token-backed **session**;
those are the only paths that create a session row. Access and refresh tokens
carry the same `sid` claim, and the access token is checked against that live
session row, so revoking a session invalidates its access token immediately.
`GET /v1/auth/sessions` lists the caller's active sessions with device/user-agent
metadata, and `DELETE /v1/auth/sessions/:sessionId` revokes one. Refreshing rotates
the token within the same session. Two simultaneous refreshes of the same token
race for one atomic claim: one succeeds and the other receives `401` without
revoking a session. Session rows keep a bounded hash history of recently rotated
tokens for `JWT_REFRESH_ROTATION_GRACE_SECONDS` (default `10`), which is how a
legitimate simultaneous refresh is distinguished from replay. After that window,
reusing an old token is treated as token theft and revokes only that session
family; unrelated active sessions remain valid.

Default lifetimes: access token 30 minutes (`JWT_ACCESS_EXPIRATION_MINUTES`),
refresh token 30 days (`JWT_REFRESH_EXPIRATION_DAYS`). Expired token documents are
removed by a MongoDB TTL index.

Passwords must be 8–72 UTF-8 bytes and include a letter and a number; bcrypt
cost is configured by `BCRYPT_COST` (default `10`). Unknown-account login still
performs a dummy bcrypt comparison so response timing does not reveal whether
the address exists. In production, administrators must enroll MFA by default.
### Access token requirements

- `alg: HS256`, `type: "access"`.
- The subject (`sub`) must resolve to an existing, active, non-deleted user.
- Missing, expired, malformed, wrong-type (`refresh` instead of `access`), or
  stale-password tokens return
  `401 {"code": 401, "errorCode": "UNAUTHORIZED", "message": "Please authenticate"}`.

### Email verification and verified email changes

**Ratified login rule:** unverified accounts may still log in so they can reach
account and verification endpoints. `isEmailVerified` is exposed on the user
object. `POST /v1/auth/send-verification-email` (authenticated) sends a
single-use token; `POST /v1/auth/verify-email` consumes it. `POST
/v1/auth/forgot-password` sends a reset link only to a verified address; for an
unverified account it sends the verification link instead. Password-reset token
generation refuses unverified accounts, and an admin password-reset request for
an unverified user sends verification rather than a reset link.

Changing an email is a two-step, mailbox-verified operation; it never changes
the canonical `email` or `isEmailVerified` directly. The request stores the
proposed address in `pendingEmail` (with `pendingEmailRequestedAt` and
`pendingEmailExpiresAt`) and requires the current password plus a current MFA
factor when MFA is enabled. A verification link is sent to the new address and
a notice with no token is sent to the current address. The single-use request
and confirmation endpoints are listed below; an admin can request a change for
another user through `POST /v1/users/:userId/email-change` (`manageUsers`, with
the administrator's own password/MFA), which uses the same pending state and
mailbox verification and is explicitly audited (`adminInitiated: true`). The
legacy email field on `PATCH /v1/users/:userId` is rejected with `400
EMAIL_CHANGE_REQUIRES_VERIFICATION` for self and admin callers.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/v1/auth/email-change` | Auth | Request a verified email change: `newEmail`, `currentPassword`, optional `mfaCode`; returns `202` with `pendingEmail`/timestamps and sends both emails |
| GET | `/v1/auth/email-change` | Auth | Read pending address, requested time, and expiry |
| POST | `/v1/auth/email-change/confirm` | Public token | Consume the confirmation token (body or query), promote the pending email, clear pending fields, set `isEmailVerified`, delete old verification/reset/email-change tokens, and revoke other refresh sessions |
| DELETE | `/v1/auth/email-change` | Auth | Cancel a pending change and invalidate its token (`204`) |
| POST | `/v1/users/:userId/email-change` | Admin (`manageUsers`) | Request the same verified change for another user using the administrator's password/MFA; canonical email changes only after mailbox verification |

## Authorization

Authorization is role-based. The `auth(...rights)` middleware requires **all**
listed rights; the role/right mapping lives in `src/config/roles.js`.

### Roles and rights

| Right | `user` | `guide` | `leadGuide` | `admin` | Used by |
| --- | :---: | :---: | :---: | :---: | --- |
| `viewAttractions` | ✓ | ✓ | ✓ | ✓ | No route currently requires it |
| `createReview` | ✓ | ✓ | ✓ | ✓ | Creating reviews |
| `manageReviews` | ✓ | — | — | ✓ | Reading/updating reviews, `GET /users/me/reviews` |
| `deleteReview` | ✓ | — | — | ✓ | Deleting reviews |
| `manageUser` | ✓ | ✓ | ✓ | ✓ | Own profile, `/users/me`, deactivation |
| `getUsers` | — | — | — | ✓ | Listing/fetching users |
| `manageUsers` | — | — | — | ✓ | Admin user CRUD, restore requests, audit log |
| `manageDestinations` | — | — | — | ✓ | Destination writes |
| `manageAttractions` | — | — | — | ✓ | Attraction writes |
| `manageTours` | — | ✓ | ✓ | ✓ | Tour writes |
| `manageBookings` | — | — | — | ✓ | Booking confirm/complete/no-show and admin booking access |
| `managePayments` | — | — | — | ✓ | Payment capture/refund, ledger, and payout administration |
| `manageGuides` | — | — | ✓ | ✓ | Reserved; no routes yet |

Notes:

- `auth()` with no arguments means "any authenticated user" and is not
  role-restricted.
- Admins hold every granular permission and every legacy right. They can create
  reviews under the same completed-booking eligibility rules as other authors,
  but cannot edit another user's review (the service requires the original
  author).
- Guides and lead guides cannot read, update, or delete reviews (they lack
  `manageReviews` and `deleteReview`); they can only create them. Users can read
  all reviews and update/delete their own.
- Ownership checks are enforced in the service/controller layer in addition to
  rights: reviews require the original author (or admin for delete/moderation),
  profiles require the owner or an admin, restore requests require the owner or
  an admin. Admin-only per-user actions (password resets and session management)
  re-check the admin role explicitly because the auth middleware lets callers
  through on their own `:userId`; role assignment now uses `roles.manage`.

### Granular permissions

New administrative routes use `authorize(...permissions)` instead of the
legacy right names. Permissions are defined in `src/config/permissions.js`
(for example `operations.read`, `operations.create`, `approvals.decide`,
`exports.create`, and `audit.export`). A `Role` document stores a role's
permissions, while the legacy rights above remain accepted during migration.
The built-in roles are synchronized from code at application startup. Custom
roles can be created, edited, and assigned through `/v1/admin/roles` and the
existing `PATCH /v1/users/:userId/role` route. Custom roles may only contain
the granular permission catalogue; legacy rights remain on the built-in roles
while older routes migrate. Unlike `auth()`, `authorize()` never grants access
because the caller's id matches a `:userId` parameter; ownership stays an
explicit service-layer check.

Effective access is the union of granular permissions and legacy rights from the
same role resolver used by route authorization. Role assignment/removal and
custom-role create/update compare that entire union: the actor must hold every
right the target role has (or had, for removal), including legacy route rights.
A manager cannot obtain a right through role assignment that they do not already
hold. The built-in `admin` role is the full superset of both catalogues so it can
still manage every built-in and custom role.

The `operational-data` group includes `bookings.read`, `payments.read`,
`payouts.read`, `people.read`, and `reviews.read`. These are domain read grants
reserved for forthcoming operational read/export surfaces; no existing route
requires them yet.

The `content` group also includes `legal.read` (view legal document versions
and platform settings) and `legal.publish` (create/edit drafts, publish, retire,
and edit platform settings). Public legal document reads need no permission,
and any authenticated user may record acceptance of their own policies.

When the security policy enables an admin IP allowlist or requires MFA for a
role, `auth()` blocks affected authenticated requests before the route runs.
MFA enrollment routes under `/v1/auth/mfa/` remain reachable so an administrator
can enroll, but the admin IP policy still applies to them.

## Conventions

### Content types

- JSON requests: `Content-Type: application/json`.
- Upload requests: `multipart/form-data`. Object/array fields (`location`,
  `highlightSpots`, `startDates`, `guides`, …) must be JSON-encoded strings; the
  `parseJsonFields` middleware decodes them before Joi validation.
- Responses are JSON unless the status is `204 No Content`.

### Response envelopes

Most endpoints return a wrapper, but not all. Treat the reference below as
authoritative:

| Shape | Example endpoints |
| --- | --- |
| `{ "status": "success", "<resource>": ... }` | Most list/get/create routes |
| Raw document | `POST /v1/destinations`, `GET /v1/destinations/:destinationId`, `PATCH /v1/users/:userId` |
| `{ "message": ..., "data": ... }` | `PATCH` attractions and tours |
| `204 No Content` | Most deletes, logout, password/email actions (review deletion returns `200`) |

Pagination-capable endpoints nest the paginated object under the resource name:

```json
{
  "status": "success",
  "tour": {
    "results": [],
    "page": 1,
    "limit": 10,
    "totalPages": 0,
    "totalResults": 0
  }
}
```

The property name follows the controller's response key (`tour`, `tours`,
`attractions`, `review`, `users`, `destinations`); each endpoint section states
its exact shape.

#### v2 normalized envelope

Every JSON route is also mounted under `/v2` (for example `GET /v2/tours`). The
`/v1` shapes above are unchanged; `/v2` wraps every successful JSON body in one
envelope and every error in one error envelope.

Success:

```json
{
  "status": "success",
  "data": [],
  "meta": {
    "pagination": { "page": 1, "limit": 10, "totalPages": 0, "totalResults": 0 }
  }
}
```

- `data` is the resource document, the list `results` array, or `null` for
  message-only responses.
- `meta` is omitted when there is nothing else to report. It carries
  `pagination` (`page`/`limit`/`totalPages`/`totalResults` for offset mode, or
  `limit`/`nextCursor` for cursor mode), `message` when the handler returned
  one, and endpoint-specific extras such as ledger `totals` or inbox
  `unreadCount`.
- When a v1 handler returns several resource fields (for example `payment` and
  `clientSecret`), `data` is an object containing those fields.
- `204 No Content` responses stay empty, and non-JSON responses such as the
  HTML unsubscribe pages are not enveloped.

Errors:

```json
{
  "status": "fail",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "limit must be a number"
  }
}
```

`status` is `fail` for 4xx and `error` for 5xx. `error.code` is the same stable
`errorCode` used by `/v1`; `error.details` is present when the handler supplied
validation details, and `error.stack` appears only in development.

### Pagination

Content and user list endpoints that accept `page`/`limit` default to a page size
of 10 (`GET /v1/audit-events` and `GET /v1/restore-requests/deleted` default to
25). Supported parameters:

| Parameter | Type | Default | Notes |
| --- | --- | --- | --- |
| `page` | integer ≥ 1 | `1` | 1-based |
| `limit` | integer ≥ 1 | `10` | Validated endpoints cap at `100` |
| `pagination` | `page` \| `cursor` | `page` | `cursor` starts keyset pagination without a count query |
| `cursor` | opaque string | — | Continuation token from `nextCursor`; enables cursor mode |

In default page mode the response always includes `page`, `limit`, `totalPages`,
`totalResults`, and `results`. Sort order defaults to `createdAt` ascending.
Every offset-paginated sort appends an `_id` tie-breaker in the same direction
as its final sort key, so equal timestamps never reshuffle between pages.

#### Cursor pagination

The large list endpoints also offer opt-in keyset pagination. Send
`pagination=cursor` (and optionally `limit`) to start, then pass the returned
`nextCursor` as `cursor` on the next request. Sending `cursor` alone also enables
cursor mode. Supported endpoints: `/v1/tours` (including nested tour routes),
`/v1/attractions` (including nested routes), `/v1/destinations`, `/v1/reviews`,
`/v1/users/me/reviews`, `/v1/users`, and `/v1/audit-events`; they are also
available under `/v2`.

Cursor mode returns `{ results, limit, nextCursor }` inside the endpoint's usual
wrapper (or as `data` plus `meta.pagination` under `/v2`), skips the count
query, and sets `nextCursor` to `null` on the last page. Keep the same `sortBy`
between pages: the cursor encodes the sort fields and the server rejects a
mismatch with `400 INVALID_CURSOR`. Malformed or oversized cursors, and sort
fields that are not schema fields (including legacy `popularity`), also return
`400 INVALID_CURSOR`. Combining `pagination=cursor` with `page` (or `cursor`
with `pagination=page`) returns `400 VALIDATION_ERROR`. Filters are not encoded
in the cursor, so keep them identical while walking a result set.

The default sort is `createdAt` ascending with an `_id` tie-breaker; audit events
default to `createdAt` descending. A row inserted or updated across a cursor
boundary can be skipped or repeated once, which is the usual trade-off of
keyset pagination.

### Sorting

`sortBy` accepts `field:asc` or `field:desc`. Where the endpoint allows free-form
sorting (destinations, attractions, users), multiple criteria are comma
separated:

```text
?sortBy=name:asc,createdAt:desc
```

Tours and reviews validate `sortBy` against a single field or fixed enum, so
comma-separated values are rejected there.

Some endpoints restrict the sortable fields:

| Endpoint | Allowed `sortBy` |
| --- | --- |
| `/v1/tours` | `ratingsAverage`, `attraction`, `difficulty`, `duration`, `maxGroupSize`, `price`, `priceDiscount`, `name`, `category` |
| `/v1/reviews` (and `/users/me/reviews`) | `rating`, `-rating`, `createdAt`, `-createdAt`, `popularity` |
| Destinations, attractions, users | Free-form field name with optional order |

Unknown query parameters are stripped, not rejected.

### Filtering

- Equality filters are passed as query parameters (for example
  `?category=adventure`).
- `ratingsAverage` accepts either a number or a range object:
  `?ratingsAverage[gte]=4&ratingsAverage[lte]=5`.
- Text filters are exact matches unless the model uses a regex; there is no
  full-text search endpoint.

### Geospatial queries

GeoJSON coordinates are stored as `[longitude, latitude]`, but URLs take
`latitude,longitude`.

| Pattern | Meaning |
| --- | --- |
| `/v1/destinations/destinations-within/:distance/center/:latLng/unit/:unit` | Documents inside a radius |
| `/v1/destinations/distances/:latLng/unit/:unit` | Documents sorted by distance with a `distance` field |
| `/v1/attractions/attractions-within/...`, `/v1/attractions/distances/...` | Same, for attractions |
| `/v1/tours/tours-within/...`, `/v1/tours/distances/...` | Same, for tours |

- `distance` is a positive number ≤ `20000`.
- `unit` is `km` or `mi`.
- `latLng` must be `lat,lng` with latitude in `[-90, 90]` and longitude in
  `[-180, 180]`; otherwise `400`.
- Soft-deleted documents are excluded. Secret tours are excluded from distance
  results.

Example:

```bash
curl "http://localhost:3000/v1/attractions/attractions-within/50/center/-17.8252,31.0335/unit/km"
```

### File uploads

| Resource | Field | Max files | Transformation |
| --- | --- | --- | --- |
| Destination cover | `cover` | 1 | 2000×1333 cover |
| Attraction | `mainImage` | 1 | 2000×1333 cover |
| Attraction | `images` | 3 | 2000×1333 cover |
| Attraction | `highlightImages` | 5 | 2000×1333 cover |
| Tour | `mainImage` | 1 | 2000×1333 cover |
| Tour | `images` | 3 | 2000×1333 cover |
| Profile | `photo` | 1 | 500×500 face crop |

Limits: 5 MB per file (4 MB for profile photos), 9 files per request. Allowed MIME types are `image/jpeg`,
`image/png`, `image/gif`, `image/webp`; files are also validated by decoding them
with Sharp and are rejected above 50 megapixels. Uploads go to Cloudinary under
`tourism/destinations`, `tourism/attractions`, `tourism/tours`, or
`tourism/users`.

For attractions, the number of `highlightImages` must equal the number of
`highlightSpots` in the same request, and images are matched by array position.

### Soft deletion

`DELETE` endpoints soft delete; the record disappears from normal queries but
remains recoverable for `DELETED_RETENTION_DAYS` (default 90). Responses include
an `X-Deletion-Batch-Id` header. Restore is admin-approved and whole-batch. See
[ARCHITECTURE.md#soft-delete-and-restore](./ARCHITECTURE.md#soft-delete-and-restore)
for the full lifecycle.

Uniqueness keys such as email, username, destination and attraction names remain
reserved while a record is soft-deleted. Review uniqueness is deliberately scoped
to active reviews (`deletedAt: null`): after a review is soft-deleted, its author
may create a new review for the same target. Restoring the old review while a
newer active one exists returns `409 REVIEW_RESTORE_CONFLICT` and leaves the old
review deleted.

### Idempotency

`Idempotency-Key` is accepted on the authenticated mutation routes that use the
shared idempotency middleware (including review, booking, payment, refund,
payout, export, reporting, media and administrative create/action POSTs). A
repeated request with the same key and body replays the original response and
includes `Idempotent-Replayed: true`. Reusing a key with a different body returns
`409 IDEMPOTENCY_KEY_REUSED`; a concurrent request returns
`409 IDEMPOTENCY_IN_PROGRESS`. Keys are scoped to the authenticated user and
stored for 24 hours. Successful responses, including `204`, are retained.

A `processing` record whose handler disappeared is never silently deleted and
re-run: its outcome is unknown, so it remains `IDEMPOTENCY_IN_PROGRESS` until the
TTL expires. Only an explicit 5xx/408 outcome makes the key retryable. If a
completion/failure record cannot be persisted, the API returns
`500 IDEMPOTENCY_COMPLETION_FAILED` instead of reporting success; the failed
record remains in progress so a retry cannot duplicate the mutation.

High-impact create/resend operations also persist actor-scoped domain keys so a
lost middleware record can recover safely: booking, review, payment, refund,
payout and export jobs have unique `(actor, Idempotency-Key)` indexes; template
resend uses a stable notification dedupe key. These domain keys return the
existing resource rather than creating a second one.

### Request IDs

Every response carries `X-Request-Id`. Send a safe value (`[A-Za-z0-9._-]{1,128}`)
to correlate a request with server logs; otherwise a UUID is generated.

### Errors

Errors use a single body shape with a stable machine-readable `errorCode`:

```json
{ "code": 400, "errorCode": "VALIDATION_ERROR", "message": "email must be a valid email" }
```

In development the body also includes `stack`. `message` may contain several
validation messages joined with `, `. `errorCode` is stable across releases;
clients should branch on it rather than on `message`. Under `/v2` the same
fields are nested: `{ "status": "fail" | "error", "error": { "code", "message",
"details"?, "stack"? } }`.

| Status | `errorCode` | When it occurs |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR`, `BAD_REQUEST`, `INVALID_ID`, `IDEMPOTENCY_KEY_INVALID`, `INVALID_CURSOR` | Joi validation failure, invalid ObjectId, missing token, upload/image rules, password rules, bad idempotency key, malformed or mismatched pagination cursor |
| `401` | `UNAUTHORIZED` | Missing/expired/stale access token, invalid refresh/reset/verify token, bad login |
| `400` | `INVALID_SCOPES`, `INVALID_WEBHOOK_URL`, `INVALID_WEBHOOK_EVENTS` | API client scope or outbound webhook URL/event validation failed |
| `401` | `INVALID_CLIENT` | Unknown/inactive API client or wrong client secret/token |
| `403` | `FORBIDDEN`, `REVIEW_BOOKING_REQUIRED`, `REVIEW_ACTIVITY_NOT_COMPLETED`, `INSUFFICIENT_SCOPE` | Authenticated but missing right or ownership, no completed booking for the review target, the booked activity has not ended yet, or the API client lacks a required scope |
| `404` | `NOT_FOUND`, `PROFILE_NOT_FOUND`, `API_CLIENT_NOT_FOUND`, `WEBHOOK_NOT_FOUND`, `WEBHOOK_DELIVERY_NOT_FOUND` | Document, route, caller profile, API client, outbound webhook or delivery not found |
| `409` | `CONFLICT`, `DUPLICATE_KEY`, `EMAIL_TAKEN`, `USERNAME_TAKEN`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_IN_PROGRESS`, `WEBHOOK_DELIVERY_NOT_RETRYABLE` | Duplicate review target, duplicate key, taken email or username, idempotency conflict, restore conflict, or only dead-lettered outbound deliveries can be retried |
| `413` | `REQUEST_ERROR` | Upload exceeds the size limit (5 MB; 4 MB for profile photos) or file count |
| `415` | `REQUEST_ERROR` | Unsupported or undecodable uploaded image |
| `429` | `RATE_LIMITED` | Rate limit exceeded (production only) |
| `503` | `SERVICE_UNAVAILABLE` | Readiness probe: MongoDB not connected or not answering `ping` |
| `500` | `INTERNAL_ERROR`, `IDEMPOTENCY_COMPLETION_FAILED` | Unexpected server error, or the mutation succeeded but its idempotency outcome could not be durably recorded (retry with the same key after recovery) |

`EMAIL_TAKEN` (409) is returned by the authenticated `POST /v1/users` and
`PATCH /v1/users/:userId` endpoints, where the caller may be told the address is
in use. `POST /v1/auth/register` deliberately never returns it: registration
always answers `202` and emails the address, so it cannot be used to enumerate
accounts. If a concurrent write does hit the email unique index during
registration, the request still returns the same generic `202`.

### Rate limits (production express limiters + always-on abuse backoff)

All express-rate-limit counters use the shared MongoDB `RateLimitCounter` store
(not per-process memory) and credential/email quotas are keyed by both the
normalized account identity and the client IP.

| Scope | Window | Max | Behavior |
| --- | --- | --- | --- |
| `/v1/auth/*` | 15 min | 20 failed requests / account+IP | Successful requests are not counted |
| `/v1/auth/register` | 1 hour | 10 requests / account+IP | All requests are counted |
| `/v1/auth/restore-account*` | 1 hour | 5 requests / account+IP | All requests are counted |
| `/v1/*` | 15 min | 600 requests / IP | Every request is counted |
| Authenticated API routes | 15 min | 600 requests / user+IP | Applied after authentication; every request is counted |
| Password-reset/verification sends and email-change requests | 1 hour | 10 requests / user or email+IP | Every attempt is counted, not only failures |
| Exports, reconciliation, bulk jobs, report generation, announcement send, and template resend | 1 hour | 20 requests / user | Stricter quota for resource-intensive operations |

Those express limiters skip development/test. In addition, always-on
`AuthThrottle` state in MongoDB applies exponential backoff to password login,
MFA challenge creation/verification, forgot-password and verification resend.
The state is keyed by hashes of the normalized account and IP, persists across
API processes and new MFA challenges, and returns `429 RATE_LIMITED` with a
`Retry-After` header plus `details.retryAfterSeconds`. Successful login or MFA
verification clears the matching failure state; enrolling/re-enrolling MFA also
clears it. Administrators are required to have MFA in production by default.

Password-reset, verification, account-existence/restore and email-change emails
are written to the durable `Notification` outbox (`auth.*` types) and attempted
immediately in the auth request. If SMTP fails, the request still succeeds and
`notifications:send` retries the row. The worker records per-item/stale counts
on its heartbeat. Email links use `CLIENT_URL`; verification links live for
`JWT_VERIFY_EMAIL_EXPIRATION_MINUTES` (60 minutes by default). Email messages
include branded HTML and a plain-text alternative.

## Endpoint index

`Public` means no token. `Auth` means any authenticated role. Permission names
refer to the matrix above.

| Method | Path | Access | Permission |
| --- | --- | --- | --- |
| GET | `/health` | Public | — |
| GET | `/ready` | Public | — |
| GET | `/v1/docs` | Public, development only | — |
| POST | `/v1/auth/register` | Public | — |
| POST | `/v1/auth/login` | Public | — |
| POST | `/v1/auth/mfa/verify` | Public + challenge token | — |
| GET | `/v1/auth/mfa/status` | Auth | — |
| POST | `/v1/auth/mfa/setup` | Auth | — |
| POST | `/v1/auth/mfa/confirm` | Auth | — |
| POST | `/v1/auth/mfa/disable` | Auth | — |
| POST | `/v1/auth/mfa/recovery-codes` | Auth | — |
| POST | `/v1/auth/logout` | Public (valid refresh token) | — |
| POST | `/v1/auth/refresh-tokens` | Public (valid refresh token) | — |
| POST | `/v1/auth/forgot-password` | Public | — |
| POST | `/v1/auth/reset-password` | Public (valid reset token) | — |
| POST | `/v1/auth/restore-account` | Public | — |
| POST | `/v1/auth/restore-account/confirm` | Public | — |
| POST | `/v1/auth/verify-email` | Public | — |
| POST | `/v1/auth/send-verification-email` | Auth | — |
| GET | `/v1/auth/email-change` | Auth | — |
| POST | `/v1/auth/email-change` | Auth | — |
| DELETE | `/v1/auth/email-change` | Auth | — |
| POST | `/v1/auth/email-change/confirm` | Public token | — |
| PATCH | `/v1/auth/change-password` | Auth | — |
| GET | `/v1/auth/sessions` | Auth | — |
| DELETE | `/v1/auth/sessions` | Auth | — |
| DELETE | `/v1/auth/sessions/:sessionId` | Auth | — |
| GET | `/v1/users/me` | Auth | `manageUser` |
| GET | `/v1/users/me/reviews` | Auth | `manageReviews` |
| GET | `/v1/users/me/permissions` | Auth | — |
| POST | `/v1/users/deactivate` | Auth | `manageUser` |
| POST | `/v1/users` | Auth | `manageUsers` |
| GET | `/v1/users` | Auth | `getUsers` |
| GET | `/v1/users/:userId` | Auth | `getUsers` or self |
| PATCH | `/v1/users/:userId` | Auth | `manageUsers` or self |
| POST | `/v1/users/:userId/email-change` | Auth | `manageUsers` (admin) |
| DELETE | `/v1/users/:userId` | Auth | `manageUsers` or self |
| PATCH | `/v1/users/:userId/role` | Auth | `roles.manage` |
| POST | `/v1/users/:userId/reset-password` | Auth | `manageUsers` (admin) |
| GET | `/v1/users/:userId/sessions` | Auth | `manageUsers` (admin) |
| DELETE | `/v1/users/:userId/sessions` | Auth | `manageUsers` (admin) |
| DELETE | `/v1/users/:userId/sessions/:sessionId` | Auth | `manageUsers` (admin) |
| POST | `/v1/profiles` | Auth | `manageUser` |
| GET | `/v1/profiles/:profileId` | Auth | `manageUser` (owner or admin) |
| PATCH | `/v1/profiles/:profileId` | Auth | `manageUser` (owner or admin) |
| DELETE | `/v1/profiles/:profileId` | Auth | `manageUser` (owner or admin) |
| GET | `/v1/destinations` | Public | — |
| POST | `/v1/destinations` | Auth | `manageDestinations` |
| GET | `/v1/destinations/:destinationId` | Public | — |
| PATCH | `/v1/destinations/:destinationId` | Auth | `manageDestinations` |
| DELETE | `/v1/destinations/:destinationId` | Auth | `manageDestinations` |
| GET | `/v1/attractions` | Public | — |
| POST | `/v1/attractions` | Auth | `manageAttractions` |
| GET | `/v1/attractions/top-5` | Public | — |
| GET | `/v1/attractions/attraction-stats` | Public | — |
| GET | `/v1/attractions/categories` | Public | — |
| GET | `/v1/attractions/:attractionId` | Public | — |
| PATCH | `/v1/attractions/:attractionId` | Auth | `manageAttractions` |
| DELETE | `/v1/attractions/:attractionId` | Auth | `manageAttractions` |
| GET | `/v1/attractions/attraction/:slug` | Public | — |
| GET | `/v1/attractions/slug/:slug` | Public | — |
| GET | `/v1/tours` | Public | — |
| POST | `/v1/tours` | Auth | `manageTours` |
| GET | `/v1/tours/top-5` | Public | — |
| GET | `/v1/tours/tour-stats` | Public | — |
| GET | `/v1/tours/monthly-plan/:year` | Public | — |
| GET | `/v1/tours/:tourId` | Public | — |
| PATCH | `/v1/tours/:tourId` | Auth | `manageTours` |
| DELETE | `/v1/tours/:tourId` | Auth | `manageTours` |
| GET | `/v1/tours/tour/:slug` | Public | — |
| GET | `/v1/tours/slug/:slug` | Public | — |
| GET | `/v1/tours/:tourId/similar` | Public | — |
| GET | `/v1/search/autocomplete` | Public | — |
| GET | `/v1/guides` | Public | — |
| GET | `/v1/guides/:guideId` | Public | — |
| GET | `/v1/guides/me` | Auth | — |
| PUT | `/v1/guides/me` | Auth | — |
| POST | `/v1/guides/me/verification` | Auth | — |
| GET | `/v1/admin/guides` | Auth | `manageGuides` |
| POST | `/v1/admin/guides/:guideId/verify` | Auth | `manageGuides` |
| POST | `/v1/admin/guides/:guideId/reject` | Auth | `manageGuides` |
| POST | `/v1/admin/guides/:guideId/suspend` | Auth | `manageGuides` |
| GET | `/v1/legal` | Public | — |
| GET | `/v1/legal/:kind` | Public | — |
| POST | `/v1/legal/acceptances` | Auth | — |
| GET/POST | `/v1/admin/legal/documents` | Auth | `legal.read` / `legal.publish` |
| GET/PATCH | `/v1/admin/legal/documents/:documentId` | Auth | `legal.read` / `legal.publish` |
| POST | `/v1/admin/legal/documents/:documentId/publish` | Auth | `legal.publish` |
| POST | `/v1/admin/legal/documents/:documentId/retire` | Auth | `legal.publish` |
| GET/PUT | `/v1/admin/legal/settings` | Auth | `legal.read` / `legal.publish` |
| GET/POST | `/v1/users/me/favourites` | Auth | — |
| DELETE | `/v1/users/me/favourites/:targetType/:targetId` | Auth | — |
| GET/POST | `/v1/users/me/wishlists` | Auth | — |
| GET/PATCH/DELETE | `/v1/users/me/wishlists/:wishlistId` | Auth | — |
| POST | `/v1/users/me/wishlists/:wishlistId/items` | Auth | — |
| DELETE | `/v1/users/me/wishlists/:wishlistId/items/:targetType/:targetId` | Auth | — |
| GET/POST | `/v1/users/me/itineraries` | Auth | — |
| GET/PATCH/DELETE | `/v1/users/me/itineraries/:itineraryId` | Auth | — |
| POST | `/v1/users/me/itineraries/:itineraryId/items` | Auth | — |
| PATCH/DELETE | `/v1/users/me/itineraries/:itineraryId/items/:targetType/:targetId` | Auth | — |
| GET/POST/DELETE | `/v1/users/me/recently-viewed` | Auth | — |
| DELETE | `/v1/users/me/recently-viewed/:targetType/:targetId` | Auth | — |
| POST | `/v1/bookings` | Auth | — |
| GET | `/v1/bookings` | Auth | — (admins see all) |
| GET | `/v1/bookings/availability/:tourId` | Public | — |
| GET | `/v1/bookings/:bookingId` | Auth | Owner or `manageBookings` |
| POST | `/v1/bookings/:bookingId/cancel` | Auth | Owner or admin |
| POST | `/v1/bookings/:bookingId/confirm` | Auth | `manageBookings` |
| POST | `/v1/bookings/:bookingId/complete` | Auth | `manageBookings` |
| POST | `/v1/bookings/:bookingId/no-show` | Auth | `manageBookings` |
| POST | `/v1/payments` | Auth | Owner or admin |
| GET | `/v1/payments` | Auth | — (admins see all) |
| GET | `/v1/payments/ledger` | Auth | `managePayments` |
| GET | `/v1/payments/:paymentId` | Auth | Owner or admin |
| POST | `/v1/payments/:paymentId/sync` | Auth | Owner or admin |
| POST | `/v1/payments/:paymentId/cancel` | Auth | Owner or admin |
| POST | `/v1/payments/:paymentId/capture` | Auth | `managePayments` |
| POST | `/v1/payments/:paymentId/refund` | Auth | `managePayments` |
| GET | `/v1/payments/:paymentId/refunds` | Auth | Owner or admin |
| POST | `/v1/refunds/:refundId/complete` | Auth | `managePayments` |
| POST | `/v1/payouts` | Auth | `managePayments` |
| GET | `/v1/payouts` | Auth | — (admins see all) |
| GET | `/v1/payouts/:payoutId` | Auth | Recipient or admin |
| POST | `/v1/payouts/:payoutId/mark-paid` | Auth | `managePayments` |
| POST | `/v1/payouts/:payoutId/fail` | Auth | `managePayments` |
| POST | `/v1/payout-accounts/onboarding` | Auth | Self or `managePayments` for another user |
| GET | `/v1/payout-accounts/me` | Auth | — |
| GET | `/v1/payout-accounts` | Auth | `managePayments` |
| GET | `/v1/payout-accounts/:accountId` | Auth | Owner or admin |
| POST | `/v1/payout-accounts/:accountId/onboarding-link` | Auth | Owner or admin |
| POST | `/v1/payout-accounts/:accountId/sync` | Auth | Owner or admin |
| POST | `/v1/webhooks/stripe` | Public | Signature verified |
| POST | `/v1/webhooks/paynow` | Public | Hash verified |
| POST | `/v1/tours/:tourId/reviews` | Auth | `createReview` |
| GET | `/v1/tours/:tourId/reviews` | Auth | `manageReviews` |
| PATCH | `/v1/tours/:tourId/reviews/:reviewId` | Auth | `manageReviews` (author) |
| DELETE | `/v1/tours/:tourId/reviews/:reviewId` | Auth | `deleteReview` |
| POST | `/v1/attractions/:attractionId/reviews` | Auth | `createReview` |
| GET | `/v1/attractions/:attractionId/reviews` | Auth | `manageReviews` |
| GET | `/v1/reviews` | Auth | `manageReviews` |
| GET | `/v1/reviews/:reviewId` | Auth | `manageReviews` |
| PATCH | `/v1/reviews/:reviewId` | Auth | `manageReviews` (author) |
| DELETE | `/v1/reviews/:reviewId` | Auth | `deleteReview` |
| POST | `/v1/reviews/:reviewId/report` | Auth | — |
| GET | `/v1/reviews/reports` | Auth | `manageUsers` (admin) |
| PATCH | `/v1/reviews/reports/:reportId` | Auth | `manageUsers` (admin) |
| PATCH | `/v1/reviews/:reviewId/status` | Auth | `manageUsers` (admin) |
| POST | `/v1/restore-requests` | Auth | — |
| GET | `/v1/restore-requests` | Auth | `manageUsers` |
| GET | `/v1/restore-requests/mine` | Auth | — |
| PATCH | `/v1/restore-requests/:requestId` | Auth | `manageUsers` |
| DELETE | `/v1/restore-requests/:requestId` | Auth | — |
| GET | `/v1/restore-requests/deleted` | Auth | `manageUsers` |
| GET | `/v1/restore-requests/deleted/:resourceType/:id` | Auth | `manageUsers` |
| DELETE | `/v1/restore-requests/purge/:resourceType/:id` | Auth | `manageUsers` |
| GET | `/v1/audit-events` | Auth | `manageUsers` |
| GET | `/v1/admin/summary` | Auth | `manageUsers` (admin) |
| GET | `/v1/admin/overview` | Auth | one or more of `approvals.read`, `support.read`, `webhooks.read`, `exports.read`, `jobs.read` |
| GET | `/v1/admin/notifications` | Auth | `manageUsers` (admin) |
| GET | `/v1/admin/bulk-operations` | Auth | `operations.read` |
| GET | `/v1/admin/bulk-operations/actions` | Auth | `operations.read` |
| POST | `/v1/admin/bulk-operations` | Auth | `operations.create` |
| GET | `/v1/admin/bulk-operations/:operationId` | Auth | `operations.read` |
| POST | `/v1/admin/bulk-operations/:operationId/retry` | Auth | `operations.create` |
| POST | `/v1/admin/bulk-operations/:operationId/cancel` | Auth | `operations.cancel` |
| GET | `/v1/admin/approvals` | Auth | `approvals.read` |
| GET | `/v1/admin/approvals/:approvalId` | Auth | `approvals.read` |
| POST | `/v1/admin/approvals/:approvalId/approve` | Auth | `approvals.decide` |
| POST | `/v1/admin/approvals/:approvalId/reject` | Auth | `approvals.decide` |
| GET | `/v1/admin/exports` | Auth | `exports.read` |
| POST | `/v1/admin/exports` | Auth | `exports.create` |
| GET | `/v1/admin/exports/exporters` | Auth | `exports.read` |
| GET | `/v1/admin/exports/:exportId` | Auth | `exports.read` |
| GET | `/v1/admin/exports/:exportId/download` | Auth | `exports.download` |
| GET | `/v1/admin/security/policy` | Auth | `security.read` |
| PATCH | `/v1/admin/security/policy` | Auth | `security.manage` |
| POST | `/v1/admin/security/audit-exports` | Auth | `audit.export` |
| GET | `/v1/admin/roles` | Auth | `roles.read` |
| GET | `/v1/admin/roles/permissions` | Auth | `roles.read` |
| POST | `/v1/admin/roles` | Auth | `roles.manage` |
| GET | `/v1/admin/roles/:roleKey` | Auth | `roles.read` |
| PATCH | `/v1/admin/roles/:roleKey` | Auth | `roles.manage` |
| DELETE | `/v1/admin/roles/:roleKey` | Auth | `roles.manage` |
| GET | `/v1/admin/deletion-batches` | Auth | `deletionBatches.read` |
| GET | `/v1/admin/deletion-batches/:batchId` | Auth | `deletionBatches.read` |
| GET | `/v1/admin/notification-outbox` | Auth | `notifications.read` |
| GET | `/v1/admin/notification-outbox/:notificationId` | Auth | `notifications.read` |
| GET | `/v1/admin/webhooks` | Auth | `webhooks.read` |
| GET | `/v1/admin/webhooks/:webhookEventId` | Auth | `webhooks.read` |
| GET | `/v1/admin/jobs` | Auth | `jobs.read` |
| GET | `/v1/admin/jobs/:name` | Auth | `jobs.read` |
| GET | `/v1/admin/support-tickets` | Auth | `support.read` |
| GET | `/v1/admin/support-tickets/:ticketId` | Auth | `support.read` |
| PATCH | `/v1/admin/support-tickets/:ticketId` | Auth | `support.manage` |
| POST | `/v1/support/tickets` | Public or Auth | — |
| GET | `/v1/support/tickets/:ticketId` | Public token or Auth | — |
| POST | `/v1/support/tickets/:ticketId/messages` | Public token or Auth | — |
| GET | `/v1/users/me/invoices` | Auth | — |
| GET | `/v1/users/me/invoices/:invoiceId` | Auth | — |
| GET/POST | `/v1/users/me/invoices/:invoiceId/share-links` | Auth | — |
| DELETE | `/v1/users/me/invoices/:invoiceId/share-links/:shareId` | Auth | — |
| GET | `/v1/public/invoices/:token` | Public capability | — |
| GET | `/v1/users/me/announcements` | Auth | — |
| POST | `/v1/users/me/announcements/:announcementId/read` | Auth | — |
| GET | `/v1/gift-cards/products` | Public | — |
| POST | `/v1/gift-cards/orders` | Public | — |
| GET | `/v1/gift-cards/orders/:orderId` | Public receipt token | — |
| POST | `/v1/gift-cards/balance` | Public | — |
| GET | `/v1/admin/gift-card-orders/exceptions` | Auth | `giftcards.manage` |
| POST | `/v1/admin/gift-card-orders/exceptions/:exceptionId/resolve` | Auth | `giftcards.manage` |
| GET | `/v1/admin/analytics/revenue` | Auth | `analytics.read` |
| GET | `/v1/admin/analytics/top-tours` | Auth | `analytics.read` |
| GET | `/v1/admin/analytics/top-destinations` | Auth | `analytics.read` |
| GET | `/v1/admin/analytics/conversion` | Auth | `analytics.read` |
| GET | `/v1/admin/analytics/cancellations` | Auth | `analytics.read` |
| GET | `/v1/admin/analytics/guide-earnings` | Auth | `analytics.read` |
| GET | `/v1/admin/analytics/ledger-summary` | Auth | `analytics.read` |
| GET | `/v1/admin/reports` | Auth | `analytics.read` |
| GET | `/v1/admin/reports/:reportKey/run` | Auth | `analytics.read` |
| GET | `/v1/admin/report-views` | Auth | `analytics.read` |
| POST | `/v1/admin/report-views` | Auth | `analytics.read` |
| GET | `/v1/admin/report-views/:viewId` | Auth | `analytics.read` (owner) |
| PATCH | `/v1/admin/report-views/:viewId` | Auth | `analytics.read` (owner) |
| DELETE | `/v1/admin/report-views/:viewId` | Auth | `analytics.read` (owner) |
| GET | `/v1/admin/report-views/:viewId/run` | Auth | `analytics.read` (owner) |
| POST | `/v1/oauth/token` | Public (client credentials) | — |
| GET | `/v1/partner/me` | API client | — |
| GET | `/v1/partner/me/usage` | API client | `usage:read` |
| GET | `/v1/partner/tours` | API client | `catalog:read` |
| GET | `/v1/partner/tours/:tourId` | API client | `catalog:read` |
| GET | `/v1/partner/attractions` | API client | `catalog:read` |
| GET | `/v1/partner/attractions/:attractionId` | API client | `catalog:read` |
| GET | `/v1/partner/destinations` | API client | `catalog:read` |
| GET | `/v1/partner/destinations/:destinationId` | API client | `catalog:read` |
| GET | `/v1/partner/guides` | API client | `guides:read` |
| GET/POST | `/v1/admin/api-clients` | Auth | `apiClients.read` / `apiClients.manage` |
| GET/PATCH | `/v1/admin/api-clients/:clientId` | Auth | `apiClients.read` / `apiClients.manage` |
| POST | `/v1/admin/api-clients/:clientId/rotate-secret` | Auth | `apiClients.manage` |
| POST | `/v1/admin/api-clients/:clientId/deactivate` | Auth | `apiClients.manage` |
| GET | `/v1/admin/api-clients/:clientId/usage` | Auth | `apiClients.read` |
| GET/POST | `/v1/admin/outbound-webhooks` | Auth | `webhooks.outbound.read` / `webhooks.outbound.manage` |
| GET/PATCH/DELETE | `/v1/admin/outbound-webhooks/:webhookId` | Auth | `webhooks.outbound.read` / `webhooks.outbound.manage` |
| POST | `/v1/admin/outbound-webhooks/:webhookId/rotate-secret` | Auth | `webhooks.outbound.manage` |
| GET | `/v1/admin/outbound-webhooks/deliveries` | Auth | `webhooks.outbound.read` |
| GET | `/v1/admin/outbound-webhooks/deliveries/:deliveryId` | Auth | `webhooks.outbound.read` |
| POST | `/v1/admin/outbound-webhooks/deliveries/:deliveryId/retry` | Auth | `webhooks.outbound.manage` |

Geo endpoints are listed in their resource sections; nested tours/reviews share
the same handlers as their flat counterparts.

## Health

### `GET /health`

Liveness. Always `200` while the process is running; does not touch MongoDB.

```json
{
  "status": "ok",
  "uptime": 42,
  "timestamp": "2026-12-11T11:00:00.000Z",
  "requestId": "b0f5…"
}
```

### `GET /ready`

Readiness. Returns `200` only when Mongoose is connected **and**
`db.admin().ping()` succeeds; otherwise `503`.

```json
{
  "status": "ok",
  "database": "connected",
  "timestamp": "2026-12-11T11:00:00.000Z",
  "requestId": "b0f5…"
}
```

`database` is one of `connected`, `disconnected`, `unreachable`. Use `/health`
for the container/process liveness check and `/ready` for load-balancer
readiness; the Docker healthcheck uses `/health`.

## Auth endpoints

### `POST /v1/auth/register`

Public. Creates a user (default role `user`) and emails the address next steps.
No tokens are issued here; call `POST /v1/auth/login` afterwards.

| Body field | Type | Rules |
| --- | --- | --- |
| `username` | string | Required, trimmed, 3–30 characters, unique |
| `email` | string | Required, valid email, ≤ 254 characters, trimmed and lowercased, unique |
| `password` | string | Required, ≥ 8 characters, at least one letter and one digit |

Response `202` with a fixed body:

```json
{ "status": "success", "message": "Check your inbox for the next steps." }
```

The response is identical whether the email is new, already registered, or
belongs to a soft-deleted account, so the endpoint cannot be used to enumerate
accounts. Depending on the account state, the address receives:

- a verification link (new or unverified account),
- a "you already have an account" email with a sign-in and password-reset link
  (verified account),
- an account-restore link (soft-deleted account), or
- no email (deactivated account; it cannot sign in and is not restorable here).

A taken username returns `409 USERNAME_TAKEN`; usernames are public. `400` for
validation errors, `429` when the production registration limit is exceeded.
Registration also sends email on duplicate attempts, so every request counts
against that limit.

### `POST /v1/auth/login`

Public.

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | Required |
| `password` | string | Required |

Response `200` with `{ user, tokens }`. Invalid credentials or a deactivated
account return `401 Incorrect email or password`. The `email` field is a plain
required string: malformed addresses are treated as invalid credentials (`401`),
not validation errors (`400`).

If MFA is enabled, login returns `202` with `{ mfaRequired: true, mfaToken, expiresAt }`
instead of tokens. Submit the token and a TOTP or recovery code to
`POST /v1/auth/mfa/verify`. If the policy requires MFA for the account's role
but the user has not enrolled, login still returns tokens with
`mfaEnrollmentRequired: true`, but authenticated routes other than the MFA
enrollment endpoints are denied until enrollment completes.

### MFA endpoints

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/v1/auth/mfa/verify` | Public + challenge token | Exchange a login challenge and second factor for tokens |
| GET | `/v1/auth/mfa/status` | Auth | Current enrollment and recovery-code count |
| POST | `/v1/auth/mfa/setup` | Auth | Start TOTP setup; requires the current password and returns a secret and `otpauth` URI |
| POST | `/v1/auth/mfa/confirm` | Auth | Confirm a TOTP code and return one-time recovery codes |
| POST | `/v1/auth/mfa/disable` | Auth | Disable MFA; requires the current password and a TOTP or recovery code |
| POST | `/v1/auth/mfa/recovery-codes` | Auth | Regenerate recovery codes using the current password and a second factor |

TOTP codes are accepted within a one-step clock window and a step cannot be
reused. Recovery codes are stored as hashes and consumed on use. Confirming or
disabling MFA revokes every other refresh session. A role required to use MFA
by policy cannot disable it until the policy changes.

### `POST /v1/auth/logout`

Public. Invalidates one refresh token.

| Body field | Type | Rules |
| --- | --- | --- |
| `refreshToken` | string | Required |

`204` on success; `404` when the token does not exist or was already used
(the token document is deleted, not blacklisted).

### `POST /v1/auth/refresh-tokens`

Public. Rotates a refresh token within its existing session.

| Body field | Type | Rules |
| --- | --- | --- |
| `refreshToken` | string | Required, not blacklisted, not expired, and must still be the session's current token |

Response `200` with a new `{ access, refresh }` pair. The claim is one atomic
condition on the presented token plus user, refresh type, expiry, and
non-blacklisted state; the row is never upserted. `401` for an invalid, expired,
or already-rotated token. Of two simultaneous refreshes, at most one wins; a
loser inside the bounded history/grace window gets `401` without session
revocation. Replaying an old token after the grace window revokes its own session
family only.

### `POST /v1/auth/forgot-password`

Public. Sends a reset email if the account exists.

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | Required, valid email, ≤ 254 characters, trimmed and lowercased |

Always returns `204`, whether or not the account exists (anti-enumeration).

### `POST /v1/auth/reset-password`

Public. Consumes a reset token.

| Field | Location | Rules |
| --- | --- | --- |
| `token` | body (preferred) or query (deprecated) | Required |
| `password` | body | Required, same rules as registration |

`204` on success, `400` when the token is missing, `401` for an invalid/expired
token. Resetting revokes existing refresh tokens.

### `POST /v1/auth/change-password`

Authenticated. Changes the current user's password.

| Body field | Type | Rules |
| --- | --- | --- |
| `currentPassword` | string | Required, must match |
| `password` | string | Required, new password rules |

`200 {"status":"Ok","message":"Password changed successfully"}`. Wrong current
password or invalid new password → `400`. Existing refresh tokens are revoked and
access tokens become stale.

### `GET /v1/auth/sessions`

Authenticated. Returns the caller's active refresh-token sessions, newest first:

```json
{
  "status": "success",
  "sessions": [
    {
      "id": "65f...",
      "userAgent": "Mozilla/5.0 ...",
      "ipAddress": "203.0.113.10",
      "createdAt": "2026-12-17T09:00:00.000Z",
      "lastUsedAt": "2026-12-17T09:30:00.000Z",
      "expiresAt": "2027-01-16T09:00:00.000Z",
      "current": true
    }
  ]
}
```

Token material is never returned. `current` marks the session tied to the
access token used for the request.

### `DELETE /v1/auth/sessions/:sessionId`

Authenticated. Revokes one of the caller's sessions (`204`); the associated
access token stops working immediately. Another user's session id returns
`404 SESSION_NOT_FOUND`.

### `DELETE /v1/auth/sessions`

Authenticated. Revokes the caller's other sessions and keeps the current one by
default. Pass `?keepCurrent=false` to revoke every session including the current
one. Returns `{"status":"success","revoked":1}`.

### `POST /v1/auth/send-verification-email`

Authenticated. Sends a verification email. `204`; already-verified users also get
`204` without a new email.

### `POST /v1/auth/verify-email`

Public.

| Field | Location | Rules |
| --- | --- | --- |
| `token` | body (preferred) or query (deprecated) | Required |

`204` on success, `400` when missing, `401` for invalid/expired tokens.

### `POST /v1/auth/restore-account`

Public. Requests an account-restore email for a **soft-deleted** account. Always
`204` to avoid revealing whether an account exists. Rate-limited to 5 requests
per hour per IP in production.

| Body field | Type | Rules |
| --- | --- | --- |
| `email` | string | Required, valid email, ≤ 254 characters, trimmed and lowercased |

### `POST /v1/auth/restore-account/confirm`

Public. Converts a restore email token into a pending restore request
(`status: "pending"`) that an admin must approve.

| Body field | Type | Rules |
| --- | --- | --- |
| `token` | string | Required, single-use |

`201 {"status":"success","request":{…}}`. `400` when missing and `401` for an
invalid or expired token. This endpoint is rate-limited together with
`/v1/auth/restore-account` (5/hour/IP in production).

## User endpoints

Models return `id` (not `_id`) and omit `__v`, `createdAt`, `updatedAt`, and
private fields such as `password`.

### `GET /v1/users/me`

Authenticated (`manageUser`). Returns the caller with their profile populated.

```json
{
  "status": "success",
  "user": {
    "id": "65f...",
    "username": "Tendai Moyo",
    "email": "admin@example.com",
    "role": "admin",
    "isEmailVerified": false,
    "profile": { "personal_info": { "firstName": "Tendai" }, "photo": { "url": "…" } }
  }
}
```

### `GET /v1/users/me/reviews`

Authenticated (`manageReviews`). Lists the caller's reviews. Accepts the same
filters as `GET /v1/reviews`: `rating` (number or `gte`/`lte` object), `user`,
`attraction`, `tour`, `sortBy`, `limit`, `page`. `user` defaults to the caller.

### `GET /v1/users/me/permissions`

Authenticated (no additional permission required). Returns the caller's
effective granular permissions and legacy route rights. This uses the same role
resolver as authorization; it is not just the permissions stored on the role
document.

```json
{
  "status": "success",
  "subjectId": "65f...",
  "role": "supportAgent",
  "permissions": ["support.read", "support.reply"],
  "rights": []
}
```

`permissions` contains sorted granular catalogue keys and `rights` contains
sorted legacy route rights. Both arrays are deduplicated. Stored values outside
those catalogues are omitted because no route can enforce them. The response is
sent with `Cache-Control: no-store`; role changes are reflected on the next
request.

### `POST /v1/users/deactivate`

Authenticated (`manageUser`). Non-destructive deactivation: sets `active: false`
and the profile's `profile_status: false`. Returns `204`. The account cannot log
in while deactivated and is not restorable through the soft-delete restore
workflow (use a restore request only for deleted records).

### `POST /v1/users`

Admin (`manageUsers`). Creates a user directly.

| Body field | Type | Rules |
| --- | --- | --- |
| `username` | string | Required, trimmed, 3–30 characters |
| `email` | string | Required, valid email, ≤ 254 characters, trimmed and lowercased, unique |
| `password` | string | Required, password rules |
| `role` | string | Required, one of `user`, `guide`, `leadGuide`, `admin` |

`201 {"status":"success","user":{…}}`; `400` for validation, `409 EMAIL_TAKEN`
for a duplicate email.

### `GET /v1/users`

Admin (`getUsers`). Query: `username`, `role`, `sortBy`, `limit` (≤ 100), `page`.
Returns `{ status, users: { results, … } }`.

### `GET /v1/users/:userId`

Admin, or the caller's own ID. Returns the user with `profile` populated.
`403` if another non-admin requests the record; `404` if missing.

### `PATCH /v1/users/:userId`

Admin, or self. Updates `username` only; at least one field is required.
Password changes are rejected (`400`) — use `PATCH /v1/auth/change-password`.
`username` is trimmed and must be 3–30 characters. A supplied email equal only
by case/whitespace to the stored address is accepted as a no-op; any different
email is rejected with `400 EMAIL_CHANGE_REQUIRES_VERIFICATION` and must go
through the verified email-change flow above. Admin callers do not get a direct
write bypass: `POST /v1/users/:userId/email-change` is the audited, still
mailbox-verified request path. Returns the raw user document (no wrapper).

### `PATCH /v1/users/:userId/role`

Admin (`manageUsers`; the admin role is re-checked so a user cannot change their
own role). Body `{ "role": "user" | "guide" | "leadGuide" | "admin" }`.
Returns `{"status":"success","user":{…}}`. Changing the role revokes the target's
refresh sessions, and the last active admin cannot be demoted
(`409 LAST_ADMIN`). Role is accepted only at creation via `POST /v1/users` and
through this endpoint; the general user update endpoint does not accept it.

### `POST /v1/users/:userId/reset-password`

Admin (`manageUsers`). For a verified target, generates a single-use
reset-password token, emails the reset link, and revokes the user's refresh
sessions. Returns `202 {"status":"success","message":"Password reset email sent"}`.
For an unverified target, no reset token is generated or sent: the endpoint
emails the verification link and returns
`202 {"status":"success","message":"Verification email sent"}`. The admin never
sees or chooses the new password. `404` if the active user is missing.

### `GET /v1/users/:userId/sessions`

Admin (`manageUsers`). Lists the target user's active sessions using the same
shape as `GET /v1/auth/sessions` (without a `current` session).

### `DELETE /v1/users/:userId/sessions/:sessionId`

Admin (`manageUsers`). Revokes one target session (`204`; `404
SESSION_NOT_FOUND` if it does not belong to that user). The target's associated
access token is invalidated immediately.

### `DELETE /v1/users/:userId/sessions`

Admin (`manageUsers`). Revokes every session for the target user. Returns
`{"status":"success","revoked":N}`.

### `DELETE /v1/users/:userId`

Admin, or self. Soft deletes the user, their profile, and cascade records.
Returns `204` with `X-Deletion-Batch-Id`. Optional `reason` in the body or query
(≤ 500 characters). See [Soft deletion](#soft-deletion).

### Legacy profile mounts

`/v1/users/profile` and `/v1/users/:profileId/profile` are legacy aliases for the
profile routes below. Prefer `/v1/profiles`.

## Profile endpoints

Profiles contain `personal_info`, `contact_details`, `emergency_contacts`, and a
`photo`. The owning user is always derived from the token, never from the body.
`GET`/`PATCH`/`DELETE` on `/v1/profiles` and `/v1/profiles/me` resolve the
caller's profile; `/v1/profiles/:profileId` is owner-checked with an admin override.
Admins may also read, update, and delete another user's profile through the
`:profileId` routes.

All profile strings are trimmed. Field limits:

| Field | Rules |
| --- | --- |
| `personal_info.firstName` / `lastName` | ≤ 80 characters |
| `personal_info.age` | integer 0–150 |
| `contact_details.phone.mobile` / `.work` | ≤ 40 characters |
| `contact_details.email.personal` / `.work` | valid email, ≤ 254 characters, lowercased |
| `contact_details.social_media.x` / `.linkedin` | ≤ 300 characters (plain text, not required to be a URL) |
| `emergency_contacts` | at most 5 entries |
| emergency contact `name` | required when an entry is present, ≤ 80 characters |
| emergency contact `relationship` | ≤ 80 characters |
| emergency contact `phone` | ≤ 40 characters |
| emergency contact `notes` | ≤ 500 characters, may be empty |

Profile `POST`/`PATCH` bodies may contain no profile fields (for example, a
photo-only create or update). Profile photos are limited to 4 MB.

### `POST /v1/profiles`

Authenticated (`manageUser`). Creates the caller's profile and links it on the
user. Multipart field `photo` is optional; JSON fields `personal_info`,
`contact_details`, `emergency_contacts` may be sent as JSON strings. Returns
`201 {"status":"success","newProfile":{…}}`. A user may have only one profile;
a second request returns `403`.

### `GET /v1/profiles/:profileId`

Authenticated (`manageUser`), owner or admin. Returns
`{"status":"success","data":{…}}`. Other non-admin users get `403`.

### `PATCH /v1/profiles/:profileId`

Authenticated (`manageUser`), owner or admin. Same fields as create; `user`
cannot be reassigned. Replaced photos are deleted from Cloudinary. Admin edits of
another user's profile are audited as `profile.updated`. Returns
`{"status":"success","data":{…}}`.

### `DELETE /v1/profiles/:profileId`

Authenticated (`manageUser`), owner or admin. Soft deletes the profile; `204`
with `X-Deletion-Batch-Id`.

## Destination endpoints

A destination has `name` (unique), `summary`, `description`, `keywords`, a GeoJSON
`location` (`Point`), and a Cloudinary `cover`. Slugs are generated from `name` on
save.

### `GET /v1/destinations`

Public. Query: `name`, `sortBy`, `limit` (≤ 100), `page`.

```json
{ "status": "success", "destinations": { "results": [], "page": 1, "limit": 10, "totalPages": 0, "totalResults": 0 } }
```

### `POST /v1/destinations`

Admin (`manageDestinations`). `multipart/form-data`:

| Field | Type | Rules |
| --- | --- | --- |
| `name` | string | Required, unique |
| `summary` | string | Required |
| `description` | string | Optional |
| `keywords` | JSON array of strings | Optional |
| `location` | JSON object | Required; `{ "type": "Point", "coordinates": [lng, lat] }` |
| `cover` | file | Optional image |

Returns `201` with the raw destination document.

### `GET /v1/destinations/:destinationId`

Public. Returns the destination with `includesAttraction` populated (name,
summary, slug) — the raw document, not wrapped. `404` if missing.

### `PATCH /v1/destinations/:destinationId`

Admin (`manageDestinations`). Same fields as create, all optional. Replacing
`cover` deletes the previous asset. Returns `{ status, destination }`.

### `DELETE /v1/destinations/:destinationId`

Admin (`manageDestinations`). Soft deletes the destination **and cascades** to its
attractions, their tours, and all related reviews. `204` with
`X-Deletion-Batch-Id`. Optional `reason` (body or query).

### `GET /v1/destinations/destinations-within/:distance/center/:latLng/unit/:unit`

Public. Returns `{ status, results, destination: [...] }` for destinations inside
the radius.

### `GET /v1/destinations/distances/:latLng/unit/:unit`

Public. Returns `{ results, distance: [{ _id, name, distance }] }` sorted nearest
first.

## Attraction endpoints

An attraction has `attractionName` (unique), `altName`, `category`, `summary`,
`description`, `openingHours`, `slogan`, `isAccessibleForFree`, `publicAccess`,
GeoJSON `location`, up to 5 `highlightSpots`, `mainImage`, `images`, and a
`destination` reference (populated as `{ id, name }` on reads unless deleted).

### `GET /v1/attractions`

Public. Query: `attractionName`, `category`, `slug`, `destination` (ObjectId),
`ratingsAverage` (number or `{gte,lte}`), `sortBy`, `limit` (≤ 100), `page`.
Returns `{ status, attractions: { results, … } }`.

### `POST /v1/attractions`

Admin (`manageAttractions`), `multipart/form-data`:

| Field | Type | Rules |
| --- | --- | --- |
| `attractionName` | string | Required, unique |
| `altName`, `category`, `summary`, `description`, `openingHours`, `slogan`, `isAccessibleForFree`, `publicAccess`, `destination` | — | Optional additional fields |
| `location` | JSON object | Required; coordinates `[lng, lat]` |
| `highlightSpots` | JSON array | Max 5; each `{ name, type: "Point", coordinates, description }` |
| `mainImage` | file | Optional |
| `images` | files | Up to 3 |
| `highlightImages` | files | Up to 5; count must match `highlightSpots` |

Returns `201 { status, attraction }`. Mismatched highlight image count → `400`.

### `GET /v1/attractions/:attractionId`

Public. Populates `reviews` and `tours`. Returns `{ status, attraction }`.

### `PATCH /v1/attractions/:attractionId`

Admin (`manageAttractions`). Same fields, all optional. Text-only updates preserve
existing highlight images when the number of spots is unchanged. Replaced images
are deleted from Cloudinary. Returns `{ message, data }`.

### `DELETE /v1/attractions/:attractionId`

Admin (`manageAttractions`). Soft deletes the attraction, its tours, and related
reviews. `204` with `X-Deletion-Batch-Id`.

### `GET /v1/attractions/attraction/:slug` and `GET /v1/attractions/slug/:slug`

Public. Same result as the ID lookup, resolved by slug.

### `GET /v1/attractions/top-5`

Public. Equivalent to `GET /v1/attractions?limit=5&sortBy=-ratingsAverage`; query
parameters still apply but `limit`/`sortBy` are overwritten.

### `GET /v1/attractions/attraction-stats`

Public. Aggregates attractions rated 4.5 or higher, grouped by destination
(number of attractions, tours, ratings, and average rating). Response
`{ stats }`, sorted by average rating ascending.

### `GET /v1/attractions/categories`

Public. Returns `{ status, results, categories: ["…"] }` from the distinct
non-deleted categories. `404` when none exist.

### Geospatial

- `GET /v1/attractions/attractions-within/:distance/center/:latLng/unit/:unit` →
  `{ status, results, attraction: [...] }`
- `GET /v1/attractions/distances/:latLng/unit/:unit` →
  `{ results, distance: [{ _id, distance }] }` (attractions store
  `attractionName`, so there is no `name` field)

### Nested tours

| Method | Path | Access |
| --- | --- | --- |
| GET | `/v1/attractions/:attractionId/tours` | Public |
| POST | `/v1/attractions/:attractionId/tours` | `manageTours` |
| GET | `/v1/attractions/tours` | Public (no attraction filter) |

The nested POST sets `attraction` from the URL, so it does not need to be in the
body.

### Nested reviews

`GET`/`POST` `/v1/attractions/:attractionId/reviews` behave like the tour nesting
described under [Review endpoints](#review-endpoints). `/v1/attractions/reviews`
lists all reviews; `/v1/attractions/:attractionId/review` (singular) is an alias
for the nested collection.

## Tour endpoints

A tour has `name` (unique, 10–40 chars), `slug`, `category`, `duration`,
`maxGroupSize`, `difficulty` (`easy` | `medium` | `difficult`), `price`,
`priceDiscount` (must be below `price`), `currency` (`USD` | `ZiG`, default USD),
`summary`, `description`, `startDates`,
`locations`, `guides` (users, populated; deleted guides are omitted), `attraction`,
`mainImage`, and `images`. `ratingsAverage` and `ratingsQuantity` are denormalized
from reviews; a new tour starts at `0`/`0`. `secretTour` is hidden from all normal
queries.

### `GET /v1/tours`

Public. Query: `name`, `category`, `difficulty`, `attraction` (ObjectId),
`duration`, `maxGroupSize`, `price`, `priceDiscount`, `currency`, `ratingsAverage` (number or
`{gte,lte}`), `sortBy`, `limit` (≤ 100), `page`. Returns
`{ status, tour: { results, … } }`. Secret tours are excluded.

### `POST /v1/tours`

`manageTours` (admin, guide, leadGuide), `multipart/form-data`:

| Field | Type | Rules |
| --- | --- | --- |
| `name` | string | Required, 10–40 chars, unique |
| `duration` | integer | Required, ≥ 1 |
| `maxGroupSize` | integer | Required, ≥ 1 |
| `difficulty` | string | Required: `easy`, `medium`, `difficult` |
| `price` | number | Required, ≥ 0 (major units) |
| `currency` | string | Optional, `USD` or `ZiG`; defaults to `USD` |
| `description` | string | Required |
| `startDates` | JSON array of dates | Required, ≥ 1 |
| `locations` | JSON array | Required, ≥ 1; each `{ type, coordinates, address, description, day }` |
| `guides` | JSON array of ObjectIds | Required, ≥ 1 |
| `attraction` | ObjectId | Required unless the route is nested under an attraction |
| `category`, `summary`, `priceDiscount`, `secretTour`, `location` | — | Optional |
| `mainImage` / `images` | files | 1 / up to 3 |

Returns `201 { status, tour }`. A missing attraction → `400` with the legacy body
`{ "status": "fail", "message": "Please specify an attraction" }`.

### `GET /v1/tours/:tourId`

Public. Populates `reviews`; `guides` are populated by the model query
middleware. Returns `{ status, tour }`.

### `PATCH /v1/tours/:tourId`

`manageTours`. Same fields, all optional. Replaced images are deleted from
Cloudinary. Returns `{ message, data }`.

### `DELETE /v1/tours/:tourId`

`manageTours`. Soft deletes the tour and its reviews; `204` with
`X-Deletion-Batch-Id`.

### `GET /v1/tours/tour/:slug` and `GET /v1/tours/slug/:slug`

Public. Lookup by slug.

### `GET /v1/tours/top-5`

Public. `limit=5`, sorted by `-ratingsAverage`.

### `GET /v1/tours/tour-stats`

Public. Aggregates tours rated 4.5 or higher, grouped by difficulty (tour count,
average rating, average/min/max price). Response `{ stats }`, sorted by average
price descending.

### `GET /v1/tours/monthly-plan/:year`

Public. `year` must be an integer between 1970 and 2100. Returns
`{ plan: [{ month, numToursStarts, tours }] }` — one entry per month with tour
starts, sorted by start count and limited to 12 months.

### Geospatial

- `GET /v1/tours/tours-within/:distance/center/:latLng/unit/:unit` →
  `{ status, results, tours: [...] }`
- `GET /v1/tours/distances/:latLng/unit/:unit` →
  `{ results, distance: [{ _id, name, distance }] }` (secret tours excluded)

## Booking endpoints

A booking snapshots the tour's price in **minor units** and its ISO currency at
creation time. Tour prices remain in major units for compatibility; a booking
stores `unitPriceMinor` and `totalPriceMinor` (`price * 100`).

Status machine:

```text
pending -> confirmed -> completed
   |          |
   +-> cancelled (user/admin, releases capacity)
              +-> no-show (admin)
```

Pending bookings hold capacity until `holdExpiresAt` (default 15 minutes); the
`bookings:expire-holds` job releases expired holds. Capacity is decremented
atomically on `tour_departures`, so concurrent requests cannot oversell a
departure.

### `POST /v1/bookings`

Authenticated. Body: `tour` (ObjectId), `departureDate` (`YYYY-MM-DD`, must be
today or later in the product timezone `Africa/Harare` and one of the tour's
`startDates`; full ISO datetimes and non-calendar dates are rejected),
`partySize` (1–`maxGroupSize`), optional `notes`, `promoCode`,
`giftCardCode`, `depositPercentage` (1–99), and `balanceDueAt`.
Send an `Idempotency-Key` to make retries safe. Returns `201 { status, booking }`
with `status: "pending"`, `paymentStatus: "unpaid"`, the price snapshot, and the
cancellation policy snapshot.

Promotion discounts are snapshotted in `promoDiscountMinor`; the subtotal is in
`subtotalMinor`, and `totalPriceMinor` is the net amount after promotion. A gift
card is then applied as `giftCardCreditMinor`, and `amountDueMinor` is what
external payments must cover. With `depositPercentage`, a `DepositSchedule`
records the deposit and balance; the first successful payment is the deposit and
the next is the balance. `paymentStatus` is `deposit_paid` between the two.

Errors: `400 DEPARTURE_IN_PAST`/`INVALID_DEPARTURE`/`INVALID_PARTY_SIZE`, `404 TOUR_NOT_FOUND`,
`409 BOOKING_CAPACITY_EXCEEDED`/`BOOKING_SOLD_OUT`/`PRICE_NOT_CONFIGURED`.

### `GET /v1/bookings`

Owners see their own bookings; admins see all. Filters: `status`,
`paymentStatus`, `tour`, `from`, `to`, `sortBy`, `page`, `limit` (≤ 100).

### `GET /v1/bookings/:bookingId`

Owner or admin only.

### `POST /v1/bookings/:bookingId/cancel`

Owner or admin. Allowed from `pending` or `confirmed`; releases capacity and
cancels any in-flight payment. If the booking was paid, `refundStatus` and
`refundAmountMinor` are calculated from the snapshotted policy. A Stripe refund is
started automatically; a Paynow refund is recorded as pending for an operator to
settle (see [Refund endpoints](#refund-endpoints)). A cancellation inside the
free-cancellation window produces `refundStatus: "none"` and no refund.
The cancellation claim and capacity release are atomic and exactly-once; a
concurrent losing transition returns `409 BOOKING_INVALID_TRANSITION`.

### `POST /v1/bookings/:bookingId/confirm`

Admin (`manageBookings`). `pending -> confirmed`; clears the hold. A pending
booking whose hold has expired is rejected with `409
BOOKING_HOLD_EXPIRED` and left pending for the `bookings:expire-holds` job to
cancel, unless a payment has already succeeded (`paymentStatus` is `paid`,
`partially_refunded`, or `refunded`), in which case confirmation is allowed for
consistency with the expiry job.

### `POST /v1/bookings/:bookingId/complete`

Admin. `confirmed -> completed`.

### `POST /v1/bookings/:bookingId/no-show`

Admin. `confirmed -> no-show`.

### `GET /v1/bookings/availability/:tourId`

Public. Returns capacity, remaining places, and booked count for each start date;
pass `?date=YYYY-MM-DD` (exact calendar date only) to select one departure.

## Payment endpoints

Payments are minor-unit ledgers tied to one booking. A booking can have one
in-flight payment at a time; failed or cancelled attempts release the booking for
a retry. Successful payments confirm a pending booking automatically and clear the
capacity hold. Prices and currencies come from the booking snapshot;
there is no implicit FX. A payment normally covers the full amount due after
promotions and gift cards. When a booking has a deposit schedule, the payment
service automatically creates a `deposit` payment for the first installment and
then a `balance` payment; each payment records `purpose` and `schedule`.

Status machine:

```text
requires_payment -> requires_action -> processing -> succeeded
                              |              |
                              +-> requires_capture -> succeeded (manual capture)
                              +-> failed / cancelled
                              +-> requires_reconciliation -> resolved by retry/reconciliation
succeeded -> partially_refunded -> refunded
```

An ambiguous provider outcome (timeout, connection loss, or 5xx after the
provider may have accepted the request) keeps the local Payment active in
`requires_reconciliation`; it is not marked failed. Retrying the same request
(with the same `Idempotency-Key`) or the normal payment retry path reuses that
Payment and its persisted provider idempotency key. The reconciliation job also
retries the same attempt. Definitive provider rejections are marked `failed`.

### `POST /v1/payments`

Authenticated. Body:

| Field | Type | Rules |
| --- | --- | --- |
| `booking` | ObjectId | Required; owned by the caller (admins may pay any booking) |
| `provider` | string | `stripe` or `paynow` |
| `method` | string | `card`/`other` for Stripe; `paynow` (web checkout), `ecocash`/`onemoney` (mobile money), or `innbucks` (express) for Paynow |
| `phone` | string | Required for `ecocash` and `onemoney` (`+263…` or local digits) |
| `returnUrl` | URL | Optional client return URL |

Send an `Idempotency-Key` to make retries safe. Stripe returns a `clientSecret`
for the PaymentIntent and starts in `requires_payment`; Paynow returns
`pollUrl` and starts in `requires_action`, plus `redirectUrl` for web checkout
(`method: "paynow"`) or `instructions` for mobile/express checkout. InnBucks
express checkout also returns `authorizationCode` and `authorizationExpires`.
Returns `201 { status, payment, clientSecret? }`.

Errors: `400 PAYMENT_CURRENCY_UNSUPPORTED`/`PAYMENT_METHOD_UNSUPPORTED`/
`PAYMENT_PHONE_REQUIRED`, `403 FORBIDDEN`, `404 BOOKING_NOT_FOUND`,
`409 BOOKING_NOT_PAYABLE`/`BOOKING_ALREADY_PAID`/`BOOKING_HOLD_EXPIRED`/
`PAYMENT_ALREADY_ACTIVE`, `503 PAYMENT_PROVIDER_NOT_CONFIGURED`.
An ambiguous provider outcome returns `502 PAYMENT_PROVIDER_RECONCILIATION_REQUIRED`
and leaves the Payment in `requires_reconciliation`; retrying the same request
is safe and resumes that Payment.

For deposit bookings the `amountMinor` shown here is the next installment, not
the full booking total. The unique active-payment guard still applies between
installments.

### `GET /v1/payments`

Owners see their own payments; admins see all. Filters: `status`, `provider`,
`booking`, `user` (admin), `from`, `to`, `sortBy`, `page`, `limit` (≤ 100).

### `GET /v1/payments/:paymentId`

Owner or admin.

### `POST /v1/payments/:paymentId/sync`

Owner or admin. Retrieves the PaymentIntent from Stripe or polls the Paynow poll
URL, then applies the provider state. Useful after a checkout redirect when the
webhook is delayed. Idempotent.

### `POST /v1/payments/:paymentId/cancel`

Owner or admin. Cancels an in-flight payment, cancels the Stripe authorization
when possible, and returns the booking to `unpaid` so a new attempt can start.
Successful payments cannot be cancelled; refund them instead.

### `POST /v1/payments/:paymentId/capture`

Admin (`managePayments`). Captures a Stripe PaymentIntent created with
`STRIPE_CAPTURE_METHOD=manual` (`requires_capture`). A Paynow payment is never
capturable.

### `GET /v1/payments/:paymentId/refunds`

Owner or admin. Paginated refunds for the payment.

### `GET /v1/payments/ledger`

Admin (`managePayments`). Immutable ledger of charges (`in`), refunds and payouts
(`out`), and adjustments, newest first. Filters: `type`, `currency`, `direction`,
`from`, `to`, `page`, `limit`. Returns `{ status, ledger: { results, page, …,
totals } }` where `totals` has `chargesMinor`, `refundsMinor`, `payoutsMinor`,
`adjustmentsInMinor`, `adjustmentsOutMinor`, `providerFeesMinor`, and `netMinor`
per currency. Ledger rows keep `createdAt` so
operators can reconcile against provider settlement reports.

The ledger also records `promo_discount`, `gift_card_issue`, `gift_card_purchase`,
`gift_card_redeem`, `gift_card_refund`, `gift_card_void`,
`gift_card_reversal`, and `provider_fee` entries. `gift_card_purchase` is cash
received for a public order and is kept separate from operating cash; the
`netMinor` summary uses `charge`, `refund`, `payout`, `adjustment`, and
`provider_fee`, while payout availability additionally accounts for gift-card
cash/liability, unposted fees, pending refunds, and open disputes. The additive
`ledger.summary` report shows all categories separately.

## Refund endpoints

Refund amounts are positive minor units and may not exceed the amount received
minus prior refunds and pending reservations. Refund creation atomically reserves
the amount on the payment and, where the cancellation policy applies, against one
booking-level allocation shared by all of its payments. For a cancelled booking
the snapshotted cancellation policy caps the refund; an admin can pass
`overridePolicy: true` for a goodwill refund. A failed refund releases its
reservation. An ambiguous provider outcome keeps the reservation and the refund
in `requires_reconciliation`; reconciliation retries the same Refund with its
persisted provider idempotency key.

### `POST /v1/payments/:paymentId/refund`

Also available as `POST /v1/payments/:paymentId/refunds`. Admin
(`managePayments`). Body: optional `amountMinor` (defaults to the remaining
refundable amount), `reason` (≤ 500 chars), `overridePolicy` (boolean). Send an
`Idempotency-Key` to make retries safe. Returns
`201 { status, refund }`.

Stripe refunds execute immediately (`status: "succeeded"`). Paynow and local
rails have no automated refund API, so the refund is recorded as
`status: "pending"`, `manual: true`; an operator settles the money and calls the
completion route. Errors: `403`, `409 PAYMENT_NOT_REFUNDABLE`/
`REFUND_EXCEEDS_PAYMENT`/`REFUND_NOT_ALLOWED_BY_POLICY`/`REFUND_EXCEEDS_POLICY`/
`REFUND_REQUIRES_MANUAL_PROCESSING`, `502 REFUND_PROVIDER_RECONCILIATION_REQUIRED`.

### `POST /v1/refunds/:refundId/complete`

Admin (`managePayments`). Marks a pending manual/Paynow refund complete. Body:
required `evidenceReference` (the bank or payment-provider evidence reference).
Only pending manual/Paynow refunds can be completed this way; a verified provider
completion may also resolve a failed attempt. Completion moves the reserved
amount into the payment's refunded total, recomputes the booking payment/refund
summary, issues a refund-linked credit note, and refreshes the invoice. An
automatic credit note is never issued beyond the invoice's uncredited total.
Idempotent for an already-succeeded refund. A fully refunded invoice reports
status `credited`, not `paid`.

## Payout endpoints

Payouts pay guides/operators from the platform ledger. Ledger cash is charges
plus adjustments minus refunds, paid payouts, adjustments out, and posted
provider fees. Payout availability adds gift-card purchase cash, subtracts cash
reversals and outstanding active gift-card balances, then subtracts unposted
provider fees, pending refunds, not-yet-withdrawn dispute holds, and
pending/processing payouts. `stripe_connect` transfers execute through Stripe
Connect; `manual` and `paynow` payouts stay pending until an operator settles
them. Payout funds are reserved atomically in the creation transaction and
re-checked before settlement.
Open Stripe payment disputes hold the booking's `disputeHoldMinor`, block payouts
for that booking, and post dispute debit/reinstatement adjustments. Partial
transfer reversals set `status: "partially_reversed"` and
`reversedAmountMinor`; the ledger adjustment is only the newly reversed amount.

### `POST /v1/payouts`

Admin (`managePayments`). Body:

| Field | Type | Rules |
| --- | --- | --- |
| `recipient` | ObjectId | Required active user (guide/operator) |
| `amountMinor` | integer | Required, ≥ 1 |
| `currency` | string | `USD` or `ZiG` |
| `provider` | string | `stripe_connect`, `paynow`, or `manual` |
| `providerAccountId` | string | Optional assertion only. The server always resolves the recipient's own Stripe Connect account and requires onboarding complete, payouts enabled, and active status; a different supplied id is rejected |
| `booking` | ObjectId | Optional booking this payout relates to |
| `reference` / `notes` | string | Optional operator notes |

Send an `Idempotency-Key` to make retries safe. Returns
`201 { status, payout }`. Errors: `409 PAYOUT_INSUFFICIENT_BALANCE`,
`400 PAYOUT_ACCOUNT_REQUIRED`, `409 PAYOUT_ACCOUNT_NOT_READY`,
`400 PAYOUT_ACCOUNT_MISMATCH`, `503 PAYMENT_PROVIDER_NOT_CONFIGURED`.

### `GET /v1/payouts` and `GET /v1/payouts/:payoutId`

Recipients see their own payouts; admins see all. Filters: `status`, `provider`,
`currency`, `recipient`, `from`, `to`.

### `POST /v1/payouts/:payoutId/mark-paid`

Admin. Settles a pending/processing manual or Paynow payout, records the `payout`
ledger entry, and accepts an optional `reference` note. Settlement re-checks
available funds excluding this payout's own reservation and returns
`409 PAYOUT_INSUFFICIENT_BALANCE` without changing the payout if other refunds,
fees, disputes, or payouts have consumed the funds.

### `POST /v1/payouts/:payoutId/fail`

Admin. Marks a pending/processing payout failed with an optional `reason`.

## Payout account endpoints

Guide and operator payout accounts are Stripe Connect Express accounts. The user
starts hosted onboarding, then operators can pay them through
`POST /v1/payouts` with `provider: "stripe_connect"` (the stored account is used
when `providerAccountId` is omitted). Onboarding state is refreshed by
`account.updated` Stripe webhooks and on demand with `/sync`.

### `POST /v1/payout-accounts/onboarding`

Authenticated. Creates or reuses the caller's Connect Express account and
returns a fresh hosted onboarding link:

```json
{
  "status": "success",
  "account": { "id": "65f...", "provider": "stripe_connect", "status": "onboarding", "providerAccountId": "acct_..." },
  "onboardingUrl": "https://connect.stripe.com/...",
  "expiresAt": "2026-12-17T10:00:00.000Z"
}
```

Admins (`managePayments`) may pass `{"user":"<userId>"}` to onboard another user.
Account status is one of `pending`, `onboarding`, `active`, `restricted`, or
`disabled`.

### `GET /v1/payout-accounts/me`

Authenticated. Returns the caller's payout account, or `404
PAYOUT_ACCOUNT_NOT_FOUND` before onboarding starts.

### `GET /v1/payout-accounts`

Admin (`managePayments`). Paginated list. Filters: `status`, `provider`, `user`;
also `page`, `limit` (≤ 100), `sortBy`.

### `GET /v1/payout-accounts/:accountId`

Owner or admin. Returns the account and its onboarding/requirements state.

### `POST /v1/payout-accounts/:accountId/onboarding-link`

Owner or admin. Reissues a fresh hosted onboarding link for an existing account.

### `POST /v1/payout-accounts/:accountId/sync`

Owner or admin. Retrieves the latest account state from Stripe and updates the
stored status, enabled flags, and requirement lists.

## Webhook endpoints

Both webhook routes are mounted **before** the JSON parser and receive the raw
request bytes. They are public but authenticated by provider signatures; there is
no JWT requirement. Events are stored in `webhook_events` with a unique
`(provider, eventId)` key, so duplicate deliveries are acknowledged without
re-applying the effect.

### `POST /v1/webhooks/stripe`

Requires `Stripe-Signature`. Verifies the raw body with
`STRIPE_WEBHOOK_SECRET`, then handles `payment_intent.succeeded`,
`payment_intent.payment_failed`, `payment_intent.amount_capturable_updated`,
`payment_intent.canceled`, `charge.refunded`, `charge.refund.updated`,
`refund.updated`, `transfer.*`, and `account.updated` (Stripe Connect payout
account status) events. Unknown event types are recorded as
`ignored` and acknowledged. Invalid signatures return `400
PAYMENT_WEBHOOK_INVALID_SIGNATURE`; handler failures return `5xx` so Stripe
retries.

### `POST /v1/webhooks/paynow`

Parses the `application/x-www-form-urlencoded` body, recomputes the Paynow
SHA-512 hash over the URL-decoded values in message order plus the integration
key, and rejects mismatches with `400 PAYMENT_WEBHOOK_INVALID_SIGNATURE`. The
reference, Paynow reference, and amount are checked against the stored payment;
an amount mismatch returns `409 PAYMENT_AMOUNT_MISMATCH`. Returns `200 OK` for
accepted and duplicate updates.

## Notification endpoints

Notification preferences are per user and are **not** exposed on the normal User
response; use the dedicated endpoints. Transactional content categories default
to enabled; SMS, WhatsApp, and marketing announcements default to **disabled**
and require an explicit opt-in.

| Preference | Controls |
| --- | --- |
| `bookingUpdates` | Booking received, confirmed, cancelled, and refunded emails |
| `reminders` | Departure reminder emails |
| `reviewRequests` | Post-trip review-request emails |
| `sms` | Opt in to SMS delivery (default `false`) |
| `whatsapp` | Opt in to WhatsApp delivery (default `false`) |
| `marketing` | Opt in to controlled announcements (default `false`) |

### `GET /v1/notifications/preferences`

Authenticated. Returns `{ status, preferences }`.

### `PATCH /v1/notifications/preferences`

Authenticated. Send one or more booleans:

```json
{ "reminders": false, "reviewRequests": true }
```

Returns the updated preferences. SMS/WhatsApp are opt-in channels; users also
need a mobile number on their profile. The Worker re-checks preferences and
channel enablement before sending, so opting out also suppresses already-queued
messages.

### `GET /v1/notifications/unsubscribe?token=...`

Public, signed link included in every notification email. It returns a small
HTML confirmation page and **does not change preferences**. The token is an
HMAC-signed user/scope pair with an expiry (`UNSUBSCRIBE_TOKEN_MINUTES`, default
60) and a single-use id. Invalid, malformed, expired or already-used tokens
return `400 INVALID_UNSUBSCRIBE_TOKEN`.

### `POST /v1/notifications/unsubscribe`

Public confirmation endpoint. Send `{ "token": "..." }` (form-urlencoded or
JSON). The first successful use sets the scoped preferences to `false`; the
same token cannot be used again. It returns the same small HTML success page.

### Announcement inbox

Authenticated. Each recipient of a sent announcement gets an
`AnnouncementDelivery` receipt, independent of whether the queued email later
succeeds, fails, or is skipped by preference. Receipts are written only after
the recipient's notification is queued during `processDueAnnouncements`, so a
draft, scheduled future announcement, or cancelled-before-send announcement has
no inbox items. Users who already have an item keep it if their marketing
preference or role changes later. There is no backfill for announcements sent
before this feature existed.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/users/me/announcements` | Cursor-paginated deliveries, newest first, plus `unreadCount` |
| POST | `/v1/users/me/announcements/:announcementId/read` | Idempotently set `readAt` and return the unread count |

List query: `cursor` (opaque) and `limit` (1–50, default 20). The response is
`{ status, results, nextCursor, unreadCount }`. Each item contains `id`,
`announcementId`, `title`, `body`, `deliveredAt`, and `readAt`; it does not
include the admin audience, delivery queue, or recipient IDs. Read state is
per-recipient; another user's delivery is `404 INBOX_ITEM_NOT_FOUND`. An
invalid cursor is `400 INVALID_INBOX_CURSOR`. The inbox response is
`Cache-Control: private, no-store`. Both endpoints act only on the signed-in
user and reading them does not create audit events.

## Review endpoints

A review has `review` (trimmed, then 10–500 characters), `rating` (1–5, one decimal), `user`,
exactly one of `tour` or `attraction`, `authorSnapshot.username`, and timestamps.
Reviews also carry a moderation `status`: `published` (default), `flagged`
(reported, still visible), or `hidden` (moderator-hidden; excluded from public
listings and rating calculations).
Creating, updating, or deleting a review recalculates the target's
`ratingsAverage` and `ratingsQuantity`.

Rules:

- One review per user per tour and one per user per attraction (`409` on a
  duplicate).
- The caller must have an eligible booking: a `completed` booking with
  `completedAt` set for the tour, or (for an attraction) for a tour whose
  `attraction` is that attraction. The booked activity must have ended
  (`departureDate + tour.duration` days). Otherwise creation fails with `403`
  and `REVIEW_BOOKING_REQUIRED` (no such completed booking) or
  `REVIEW_ACTIVITY_NOT_COMPLETED` (the booking exists but the activity has not
  ended).
- Users can review both a tour and an attraction; the uniqueness keys are separate.
  Only active reviews count toward uniqueness; restoring a review that would
  duplicate an active one returns `409 REVIEW_RESTORE_CONFLICT`.
- Deleting a tour or attraction cascades to its reviews. Reviews whose **author**
  is deleted remain readable; the author falls back to
  `authorSnapshot.username`, then `"Deleted user"`.
- Admins can create reviews under the same booking eligibility rules, but
  cannot edit other users' reviews; they can delete or moderate any review.
- Reporting is available to any authenticated non-author. Moderating (hiding or
  restoring) a review is admin-only.

### `POST /v1/tours/:tourId/reviews`, `POST /v1/attractions/:attractionId/reviews`, or `POST /v1/reviews`

`createReview` (user, guide, leadGuide, admin). The target can come from the URL or from
`tour`/`attraction` in the body when using the flat route.

| Body field | Type | Rules |
| --- | --- | --- |
| `review` | string | Required, trimmed, 10–500 chars after trimming |
| `rating` | number | Required, 1–5 |
| `tour` | ObjectId | Flat route only; mutually exclusive with `attraction` |
| `attraction` | ObjectId | Flat route only; mutually exclusive with `tour` |

`201 { status, review }`; `400` for validation, `403` when the caller lacks an
eligible completed booking (`REVIEW_BOOKING_REQUIRED` or
`REVIEW_ACTIVITY_NOT_COMPLETED`), `404` when the tour/attraction does not exist,
and `409` for a duplicate. The target's existence and booking eligibility are
verified before the review is created. Send an optional `Idempotency-Key` to
make retries safe.

### `GET /v1/tours/:tourId/reviews` or `GET /v1/attractions/:attractionId/reviews`

`manageReviews` (user, admin). Lists reviews for that target; the nested target
overrides query filters. Returns `{ status, review: { results, … } }`.

### `GET /v1/reviews`

`manageReviews`. Filters: `rating` (number or `{gte,lte}`), `user`, `attraction`,
`tour`, `sortBy`, `limit` (≤ 100), `page`. Hidden reviews are excluded by
default; admins may pass `includeHidden=true` or `status=published|flagged|hidden`.
Returns `{ status, review: { … } }`.

### `GET /v1/reviews/:reviewId`

`manageReviews`. Returns `{ status, review }`.

### `PATCH /v1/reviews/:reviewId`

`manageReviews`, and the caller must be the original author (admins get `403`).
Body: optional `review` and/or `rating` (at least one). Returns
`{ message: "success", review }`.

### `DELETE /v1/reviews/:reviewId`

`deleteReview` (user, admin). Allowed for the original author or an admin.
Optional `reason` in body/query. Returns `200 {"message":"review deleted successfully"}`
with `X-Deletion-Batch-Id`.

Nested variants (`/v1/tours/:tourId/reviews/:reviewId`) behave identically; the
`tourId` is copied onto the update body when present.

### `POST /v1/reviews/:reviewId/report`

Any authenticated non-author. Body:

| Field | Rules |
| --- | --- |
| `reason` | Required, one of `spam`, `abuse`, `off_topic`, `false_information`, `other` |
| `details` | Optional, ≤ 1000 characters |

`201 { status, report }`. The first report moves a published review to
`flagged` and increments `reportedCount`. Reporting your own review returns
`403 CANNOT_REPORT_OWN_REVIEW`; a duplicate report returns
`409 REVIEW_ALREADY_REPORTED`.

### `GET /v1/reviews/reports`

Admin (`manageUsers`). Moderation queue. Filters: `status` (`pending` default
if supplied), `reason`, `review`, `reporter`; paginated with `page`, `limit`
(≤ 100). Returns `{ status, reports: { results, … } }`, newest first.

### `PATCH /v1/reviews/reports/:reportId`

Admin (`manageUsers`). Body:

| Field | Rules |
| --- | --- |
| `status` | Required: `resolved` or `dismissed` |
| `action` | Optional: `hide` (default for resolved), `restore`, or `none` |
| `resolution` | Optional, ≤ 1000 characters |

Returns `{ status, report, review }`. Resolving as `hide` sets the review to
`hidden` and recalculates the target's rating cache. An already-resolved report
returns `409 REVIEW_REPORT_ALREADY_RESOLVED`.

### `PATCH /v1/reviews/:reviewId/status`

Admin (`manageUsers`). Body `{ "status": "published" | "hidden", "reason": "…" }`.
Directly hides or restores a review and recalculates ratings. Returns
`{ status, review }`.

## Restore request endpoints

Deleted records are restored through a two-step workflow: an owner creates a
request, an admin approves it. Restores are whole-batch. Resource types are
`user`, `profile`, `attraction`, `tour`, `destination`, `review`.

### `POST /v1/restore-requests`

Authenticated. Creates a request for a record the caller owns (admins may request
any record).

| Body field | Type | Rules |
| --- | --- | --- |
| `resourceType` | string | Required, one of the six types |
| `resourceId` | ObjectId | Required |
| `reason` | string | Required, 5–500 chars |

`201 { status, request }`. Errors: `404` (not a deleted record), `403` (not the
owner), `409` (already pending, purged, or an active purge claim is in progress).

### `GET /v1/restore-requests`

Admin (`manageUsers`). Query: `status` (`pending` | `approved` | `rejected` |
`cancelled`), `resourceType`. Returns up to 100 requests, newest first, with
`requestedBy.username` populated.

### `GET /v1/restore-requests/mine`

Authenticated. Query: `status`. Returns the caller's requests.

### `PATCH /v1/restore-requests/:requestId`

Admin (`manageUsers`). Approve or reject a pending request.

| Body field | Type | Rules |
| --- | --- | --- |
| `status` | string | Required: `approved` or `rejected` |
| `decisionReason` | string | Optional, ≤ 500 chars |

`200 { status, request }`. The pending→decided transition is conditional, so
when two reviewers race exactly one succeeds and the other gets `409`. `403` if
an admin tries to approve their own request (four-eyes rule); `409` if the
request is not pending, a parent resource is still deleted (for example, restore
the destination before its attraction), the review would duplicate an active
review (`REVIEW_RESTORE_CONFLICT`), or a purge claim is active.

### `DELETE /v1/restore-requests/:requestId`

Authenticated. Cancels a pending request; allowed for the requester or an admin.
`200 { status, request }`; `403` for anyone else; `409` if the request is not
pending (the transition is conditional, so it cannot race an approval/rejection).

### `GET /v1/restore-requests/deleted`

Admin (`manageUsers`). Query: `resourceType` (required), `page`, `limit` (≤ 100).
Returns deleted records newest-first with passwords removed.

### `GET /v1/restore-requests/deleted/:resourceType/:id`

Admin (`manageUsers`). Returns one deleted record. `404` if the record is not
deleted or does not exist.

### `DELETE /v1/restore-requests/purge/:resourceType/:id`

Admin (`manageUsers`). Permanently purges a record **after**
`DELETED_RETENTION_DAYS` and only when no restore request is pending. Removes
Cloudinary assets. Purge first atomically claims the record and its batch with a
short lease, then re-checks for pending restore requests before any hard delete.
`200 { status, ...result }`; `409` when retention has not elapsed, a pending
request blocks purging, another purge already holds the claim, or the claim was
lost to a restore. A user with reviews is anonymized and their reviews are kept;
a user without reviews is purged completely.

## Audit event endpoints

### `GET /v1/audit-events`

Admin (`manageUsers`). Query: `action`, `resourceType`, `resourceId`, `batchId`,
`page`, `limit` (≤ 100; default 25). Sorted newest first. `action` and
`resourceType` must be current values from the append-only audit taxonomy;
unknown filter values return `400` with `errorCode: "VALIDATION_ERROR"` instead
of an empty result page.

```json
{
  "status": "success",
  "auditEvents": {
    "results": [
      {
        "action": "content.deleted",
        "resourceType": "tour",
        "resourceId": "65f...",
        "actorId": "65f...",
        "actorRole": "admin",
        "batchId": "b3a...",
        "reason": "Spam",
        "createdAt": "2026-12-11T11:00:00.000Z"
      }
    ],
    "page": 1,
    "limit": 25,
    "totalPages": 1,
    "totalResults": 1
  }
}
```

Audit actions include `content.deleted`, `content.restored`, `content.purged`,
`restore.requested`, `restore.approved`, `restore.rejected`, `restore.cancelled`,
`user.deleted`, `user.anonymized`, `user.created`, `user.updated`,
`user.role_changed`, `user.password_reset_requested`, `user.deactivated`,
`user.session_revoked`, `user.sessions_revoked`, `profile.updated`,
`review.reported`, `review.report_resolved`, `review.moderated`,
`auth.registered`, `auth.registration_attempted`, `auth.login_succeeded`,
`auth.login_failed`, `auth.logged_out`, `auth.token_refreshed`,
`auth.refresh_token_reuse_detected`, `auth.password_reset_requested`,
`auth.password_reset_completed`, `auth.password_changed`,
`auth.verification_email_sent`, `auth.email_verified`, `auth.email_change_requested`,
`auth.email_change_completed`, `auth.email_change_cancelled`,
`auth.account_restore_requested`, `auth.account_restore_confirmed`,
`auth.session_revoked`, `auth.sessions_revoked`, `booking.*`, `payment.*`,
`refund.*`, `payout.*`, and `payout_account.*`.
Records expire via a TTL index using the policy's `audit.retentionDays`
(default `AUDIT_RETENTION_DAYS`, 365). Changing the policy recalculates
`expireAt` for existing events relative to their `createdAt`. A
`user.role_changed` event records `effectiveBefore` and `effectiveAfter`
snapshots (including both `permissions` and legacy `rights`) alongside
`fromRole`, `toRole`, and `sessionsRevoked`.

## Admin endpoints

### `GET /v1/admin/summary`

Admin (`manageUsers`). Returns dashboard counters:

```json
{
  "status": "success",
  "summary": {
    "users": { "total": 12, "byRole": { "user": 9, "guide": 2, "leadGuide": 0, "admin": 1 } },
    "reviews": { "total": 40, "pendingReports": 1, "flagged": 2, "hidden": 1 },
    "restoreRequests": { "pending": 1 },
    "bookings": { "total": 8, "byStatus": { "confirmed": 5, "pending": 3 } },
    "payments": { "total": 6, "byStatus": { "succeeded": 6 } },
    "payouts": { "total": 2, "byStatus": { "paid": 2 }, "accounts": { "total": 3, "active": 2, "restricted": 0 } },
    "notifications": { "pending": 0, "failed": 0, "processing": 0 },
    "recentActivity": []
  }
}
```

### `GET /v1/admin/notifications`

Admin (`manageUsers`). Admin activity/notification feed from the audit trail,
newest first. Query `page`, `limit` (≤ 100, default 20). Returns
`{ status, notifications: { results, page, limit, totalPages, totalResults } }`.

### `GET /v1/admin/overview`

Authenticated. This is the permission-filtered operational overview; it does
not replace the broader legacy `summary` endpoint. The caller receives a facet
only when they hold its read permission:

| Facet | Required permission |
| --- | --- |
| `approvals` | `approvals.read` |
| `support` | `support.read` |
| `webhooks` | `webhooks.read` |
| `exports` | `exports.read` |
| `jobs` | `jobs.read` |

A caller with at least one facet gets only those keys under `counters`. A
caller with none receives `403 PERMISSION_DENIED`, rather than zeroed data for
facets they cannot read. The response is `Cache-Control: private, no-store`.
`generatedAt` is captured before the independent counts run; the counts are not
a single transaction snapshot.

```json
{
  "status": "success",
  "overview": {
    "generatedAt": "2026-12-20T09:00:00.000Z",
    "counters": {
      "approvals": { "pending": 2, "expiringSoon": 1 },
      "support": {
        "unassigned": 3,
        "byStatus": { "new": 2, "open": 2, "pending": 1, "resolved": 1, "closed": 1 }
      },
      "webhooks": {
        "byStatus": { "processing": 2, "processed": 3, "failed": 2, "ignored": 1 }
      },
      "exports": {
        "byStatus": { "queued": 2, "processing": 1, "completed": 4, "failed": 1, "expired": 2 }
      },
      "jobs": {
        "byStatus": { "healthy": 2, "running": 1, "stale": 1, "degraded": 1, "never_run": 4 },
        "activeLocks": 1
      }
    }
  }
}
```

Count definitions:

- `approvals.pending` is every record currently in `pending`. `expiringSoon`
  is the subset whose `expiresAt` is after `generatedAt` and no more than 24
  hours later.
- `support.byStatus` is zero-filled with every support status. `unassigned`
  counts tickets with no assignee in `new`, `open`, or `pending`.
- `webhooks.byStatus` is zero-filled with `processing`, `processed`, `failed`,
  and `ignored`. Processing is the raw status count; webhook workers do not
  currently define an age-based recovery threshold.
- `exports.byStatus` is zero-filled with every export status; `processing` is
  the raw status count rather than an age-based staleness classification.
- `jobs.byStatus` is zero-filled with the same derived values as
  `GET /v1/admin/jobs`; `activeLocks` counts lock records whose expiry is still
  in the future.

## Operational read surfaces

These endpoints are read-only and return paginated results. Reads do not change
state or create audit events.

| Surface | Paths | Permission | Notes |
| --- | --- | --- | --- |
| Deletion batches | `/v1/admin/deletion-batches`, `/:batchId` | `deletionBatches.read` | List includes resource counts; detail returns the root resource, cascaded resources with deleted/restored/purged state, audit events, and restore requests |
| Notification outbox | `/v1/admin/notification-outbox`, `/:notificationId` | `notifications.read` | Filter by status, type, channel, template, recipient, booking, user, or date range; list omits payloads and includes status counts; detail exposes payload and error state |
| Webhook events | `/v1/admin/webhooks`, `/:webhookEventId` | `webhooks.read` | Filter by provider, status, type, event ID, payment, or date range; includes attempts and processing errors |
| Jobs | `/v1/admin/jobs`, `/:name` | `jobs.read` | Derived health from heartbeats and locks plus scheduled-job expectations |
| Support tickets | `/v1/admin/support-tickets`, `/:ticketId` | `support.read` | Filters by status, priority, source, assignee, user, booking, or requester email; detail returns a paginated message thread |

Support replies are available as an admin write workflow described below.
Public intake and requester access are available without a staff permission;
assignment, priority, and manual status writes require `support.manage`.

### Public support intake and requester workflow

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/v1/support/tickets` | Public, or Bearer to link an account | Create a ticket and first customer-visible message |
| GET | `/v1/support/tickets/:ticketId` | Owner Bearer or `X-Support-Access-Token` | Read the requester-safe ticket thread |
| POST | `/v1/support/tickets/:ticketId/messages` | Owner Bearer or `X-Support-Access-Token` | Add a requester follow-up |

Intake accepts `subject`, `message`, optional `category` (`booking`, `payment`,
`account`, `tour`, `other`), and requester `name`/`email`/`phone`. Signed-in
callers are linked to the ticket and use their account email; an anonymous
caller must provide `email`. Clients cannot submit a status, priority, assignee,
internal tags, or user ID — those fields are stripped.

Guests receive a 256-bit opaque `accessToken` once in the creation response.
Only its SHA-256 hash is stored, with a 30-day expiry. Subsequent access sends
it in `X-Support-Access-Token`; the token is scoped to that ticket. Missing,
expired, revoked, and wrong tokens all return `404 SUPPORT_TICKET_NOT_FOUND`.
Signed-in owners use their normal Bearer token. The public projection includes
only the ticket reference/subject/category/status, requester display name, and
customer-visible messages; it excludes assignee, priority, internal tags,
staff references, and all internal message rows. A queued
`support.ticket_received` email acknowledges the reference and, for guests,
includes an access link with the token in the URL fragment.

New tickets start in `new`. A requester follow-up from `new`, `pending`, or
`resolved` moves the ticket to `open`; closed tickets reject requester replies
with `409 SUPPORT_TICKET_CLOSED`. Staff use:

`PATCH /v1/admin/support-tickets/:ticketId` (`support.manage`) with at least
one of `assigneeId` (Mongo ObjectId or `null`), `priority`, or `status`. An optional
`expectedStatus` makes the optimistic check explicit; a stale current status
returns `409 SUPPORT_TICKET_STALE`. Allowed transitions are:

- `new` → `open`, `pending`, `resolved`, `closed`
- `open` → `pending`, `resolved`, `closed`
- `pending` → `open`, `resolved`, `closed`
- `resolved` → `open`, `pending`, `closed`
- `closed` is terminal

Assignees must be active accounts with `support.read`. Status and assignment
changes are audited (`support.ticket_status_changed`,
`support.ticket_assigned`) without copying message bodies. Priority changes are
audited as `support.ticket_priority_changed`. The staff list also accepts a
`category` filter. Public intake is bounded to 20 requests/hour/IP in
production and 10 recent tickets/hour per requester email in the service.

### Bulk action catalogue

`GET /v1/admin/bulk-operations/actions` requires `operations.read` and returns
the registered actions in key order. It returns only actions whose
action-specific `permissions` the caller holds; route-level `operations.read`
is required to discover actions and `operations.create` is still required to
invoke one. A read-only operator can therefore inspect the catalogue without
being able to start an operation. The response is `Cache-Control: private,
no-store` because its contents depend on the caller.

Each descriptor includes `key`, `label`, `description`, `resourceType`,
`permissions`, `maxItems`, `supportsDryRun`, `requiredApprovals`,
`approvalTtlHours`, `requiresApproval`, and JSON Schema objects named
`selectionSchema` and `optionsSchema`. `requiresApproval` is `true`, `false`,
or `"conditional"`. `permissions` contains action-specific permissions only;
an empty array means no extra permission is required beyond the route checks.

The two schemas are generated from the same Joi validators used by create and
use JSON Schema conventions (`required`, `minLength`, `minItems`,
`additionalProperties`, and so on). They describe validation constraints and
defaults, not resolver behavior. A missing action schema is represented as an
open object because the request body already requires an object.

```json
{
  "status": "success",
  "actions": [
    {
      "key": "deletion_batches.restore",
      "label": "Restore deletion batch",
      "description": "Restore a soft-deleted batch through the four-eyes approval workflow.",
      "resourceType": "deletion_batch",
      "permissions": ["deletionBatches.manage"],
      "requiresApproval": true,
      "requiredApprovals": 1,
      "approvalTtlHours": 24,
      "maxItems": 1000,
      "supportsDryRun": true,
      "selectionSchema": {
        "type": "object",
        "additionalProperties": false,
        "required": ["batchId"],
        "properties": { "batchId": { "type": "string", "minLength": 1, "maxLength": 100 } }
      },
      "optionsSchema": { "type": "object", "additionalProperties": true }
    }
  ]
}
```

## Admin write workflows

These workflows require the normal admin bearer token and the specific write
permission listed for each endpoint. JSON state-changing requests accept an
`Idempotency-Key`; multipart media uploads are admitted once by their upload
request. Writes record audit events.

| Workflow | Endpoints | Permission | Notes |
| --- | --- | --- | --- |
| Notification retry | `POST /v1/admin/notification-outbox/:notificationId/retry` | `notifications.manage` | Only `failed` deliveries can be retried. The worker re-checks preferences and template content. The attempt counter is preserved and the endpoint grants a fresh retry budget. |
| Support reply | `POST /v1/admin/support-tickets/:ticketId/reply` | `support.reply` | Stores an immutable outbound `SupportMessage`, sets the ticket to `pending`, and queues a `support.reply` notification. Closed tickets are rejected. |
| Webhook replay | `POST /v1/admin/webhooks/:webhookEventId/replay` | `webhooks.replay` | Only failed events with a retained raw payload and matching payload hash can be replayed. Replay uses the provider processor directly, does not re-verify the original signature, increments attempt/replay counters, and records `webhook.replayed` or `webhook.replay_failed`. |
| Media library | `GET/POST /v1/admin/media`, `GET/PATCH/DELETE /v1/admin/media/:assetId`, `POST /:assetId/attach`, `DELETE /:assetId/references/:referenceId` | `media.read`, `media.manage` | Uploads are registered after Cloudinary accepts them. Attach supports tour/attraction `mainImage` and `images`, destination `cover`, and profile `photo`; the target document is updated with the embedded asset. One asset may have many references. Detaching the last reference marks the asset orphaned. |
| Media cleanup | `POST /v1/admin/media/cleanup` | `media.cleanup` | Defaults to a dry run. Actual cleanup deletes only unreferenced assets whose orphan timestamp is older than `MEDIA_ORPHAN_GRACE_HOURS`, rechecks references, and records any Cloudinary failures without deleting the stable asset record. |
| Batch restore/purge | `POST /v1/admin/deletion-batches/:batchId/restore` and `/purge` | `deletionBatches.manage` | Each endpoint creates a four-eyes approval. Approval queues the registered bulk action. Restore validates parent and uniqueness conflicts before restoring in dependency order. Purge requires an expired retention window and no pending restore request. |
| Notification templates | `GET/POST /v1/admin/notification-templates`, `GET/PATCH /:templateId`, `POST /:templateId/publish`, `/archive`, `/preview`, and `/resend` | `templates.read`, `templates.manage` | New versions start as drafts. Published and archived versions are immutable. Publishing archives the previous published version for the same key/channel/locale. Preview renders the selected version with supplied sample data without sending. Resend queues a one-off outbox delivery of a published template to a supplied recipient. |
| Announcements | `GET/POST /v1/admin/announcements`, `GET/PATCH /:announcementId`, `GET /:announcementId/preview`, `POST /:announcementId/send` and `/cancel` | `announcements.manage` | Announcements target active users with an explicit marketing opt-in (`notificationPreferences.marketing=true`), optionally filtered by role and user IDs. Preview returns an estimate and sample recipients. Send requires `confirm=true`; the worker queues one notification per recipient, deduplicated by announcement and user. Cancel skips pending queued deliveries. |

Email template previews return both `text` and `html`. A template without an
`html` body is wrapped in the branded Zim Tourism layout at preview and send
time; an authored `html` body is interpolated with HTML escaping and kept as
written.

Media assets that are still referenced are never deleted. Orphan cleanup is
safe to run repeatedly. The announcement worker runs with
`node scripts/process-announcements.js` and is exposed in job health as
`announcements:process`.

### Job health

`GET /v1/admin/jobs` shows known scheduled jobs even before their first run.
Status values are:

- `healthy`: last success is recent, or the job has no configured interval;
- `degraded`: the latest error is newer than the last success;
- `stale`: the last success is older than twice the expected interval;
- `running`: an active lock is held;
- `never_run`: no heartbeat exists.

`stale` and `never_run` jobs remain read-only here; the endpoint does not release
locks or trigger work. Lock records with an expired `expiresAt` are reported as
inactive until MongoDB's TTL monitor removes them. Financial jobs also expose
`lastRunAt`, `lastRunStatus`, `itemsChecked`, `itemsSucceeded`, `itemsFailed`,
`staleWorkCount`, and `lastRunSummary`; any failed item makes the run `failed`
and leaves the job degraded rather than updating `lastSuccessAt`.

## Financial workflow endpoints

The financial write workflows are intentionally ordered so that ledger semantics
are fixed before analytics are extended. They use the existing idempotency and
audit infrastructure.

### Promotions, gift cards, and deposit schedules

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET/POST | `/v1/admin/promo-codes` | `promotions.manage` | List/create promotional codes (`percentage` or `fixed`, currency, validity window, minimum spend, usage and per-user limits, optional tour scope) |
| GET/PATCH | `/v1/admin/promo-codes/:promoCodeId` | `promotions.manage` | Inspect/update a promotion; `code` is immutable |
| POST | `/v1/admin/promo-codes/:promoCodeId/deactivate` | `promotions.manage` | Disable future use |
| GET/POST | `/v1/admin/gift-cards` | `giftcards.manage` | List/issue gift cards; issuance records an `issue` transaction and a `gift_card_issue` ledger entry |
| GET/PATCH | `/v1/admin/gift-cards/:giftCardId` | `giftcards.manage` | Inspect the transaction history/update recipient or expiry |
| POST | `/v1/admin/gift-cards/:giftCardId/void` | `giftcards.manage` | Void remaining value |
| GET/POST | `/v1/bookings/:bookingId/payment-schedule` | Booking owner or admin | Read/create the deposit/balance schedule before payments start |
| POST | `/v1/bookings/:bookingId/gift-cards` | Booking owner or admin | Redeem a bearer gift card up to the outstanding amount |
| GET/POST | `/v1/admin/deposit-schedules` | `managePayments` | List/create schedules for operations |
| GET | `/v1/admin/deposit-schedules/:scheduleId` | `managePayments` | Inspect a schedule and its paid/balance progress |

Applying a promotion reserves a `PromoRedemption`, increments the promo's
`usedCount`, snapshots the discount, and releases the reservation if an unpaid
booking is cancelled/expired. A successful payment marks it `applied`.

Gift-card codes are bearer instruments. A redemption reduces the card balance,
creates a `GiftCardTransaction`, records a `gift_card_redeem` ledger entry, and
reduces `amountDueMinor`. If a deposit schedule exists, its total/deposit/balance
amounts are recalculated; fully covering the amount marks the booking paid. The
card debit, card transaction, ledger entry, and guarded booking credit commit in
one transaction. The route's `Idempotency-Key` is stored as the redemption
operation key, so a retry after a committed-but-lost response cannot debit a
second card or add a second booking credit.

Cancelling a gift-card-funded booking applies the same cancellation policy to
the combined cash and gift-card tender. `giftCardRefundDueMinor` records the
restorable card share and `giftCardRefundedMinor` the amount already restored to
the original card(s). The restored value increases the card balance and records
a `gift_card_refund` ledger entry; any remaining policy amount is refunded
against external payments.

### Public gift-card purchase and balance

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/v1/gift-cards/products` | Public | Server-authoritative catalogue and available providers |
| POST | `/v1/gift-cards/orders` | Public | Create an order and start checkout |
| GET | `/v1/gift-cards/orders/:orderId` | Receipt token | Poll order state; fulfilled orders include the card code |
| POST | `/v1/gift-cards/balance` | Public | Check a card balance using code plus purchaser/recipient email |

Products are fixed server-side amounts by currency (`usd-25`, `usd-50`,
`usd-100`, `usd-250`, and ZiG equivalents). The catalogue only lists products
with at least one configured provider that supports the currency. Creating an
order accepts `productId`, `provider`, optional `method`/`phone`,
`purchaserName`/`purchaserEmail`, and optional `recipientName`/`recipientEmail`.
The recipient email defaults to the purchaser email. Amounts and currency are
never accepted from the client.

Orders have their own lifecycle (`pending_payment`, `paid`, `fulfilled`,
`failed`, `cancelled`, `expired`) and do not create a booking or a `Payment`.
The creation response contains the safe `order`, provider `checkout` details,
and a one-time 256-bit `receiptToken`. Only its hash and expiry (30 days) are
stored. `GET /orders/:orderId` requires `X-Gift-Card-Receipt-Token`; missing,
wrong, and expired tokens all return `404 GIFT_CARD_ORDER_NOT_FOUND`. Once
fulfilled, the response includes the card code and current balance for that
capability holder.

`POST /v1/gift-cards/orders` also supports an `Idempotency-Key` header
(8–128 characters). The same purchaser email plus key and same normalized
order details returns `200` with `replayed: true`, refreshes checkout details,
rotates the receipt token, and never creates a second order. Reusing the key
with different details is `409 GIFT_CARD_ORDER_IDEMPOTENCY_CONFLICT`. An order
is created before provider checkout; a provider-start failure marks it `failed`
with a safe error code rather than creating a card.

Checkout uses the existing Stripe/Paynow providers with an order-specific
metadata key. Fulfilment is driven only by a successfully verified provider
webhook (or the payment reconciliation job polling the provider). The provider
amount and currency must match the order. Success atomically claims the unpaid
order, records `gift_card_purchase` (platform cash) and `gift_card_issue`
(gift-card liability), issues one card keyed uniquely by `sourceOrder`, queues
the `gift_card.purchased` recipient email, and marks the order `fulfilled`.
Duplicate or out-of-order webhook deliveries are idempotent. A later successful
event after a failed attempt is still honoured. `scripts/reconcile-payments.js`
also recovers stale pending orders and interrupted fulfilment. Verified provider
refunds and chargebacks are mapped back to the order as described below.

Publicly purchased card codes use 128 bits of CSPRNG output. `POST
/v1/gift-cards/balance` requires the code and the purchaser or recipient email;
it returns only `status`, `balanceMinor`, `currency`, and `expiresAt`. Missing
or mismatched pairs all return the same `404 GIFT_CARD_NOT_FOUND`. An active
card already past `expiresAt` becomes `expired` and reports zero redeemable
balance. Requests are rate-limited in production and neither codes nor emails
are written to the response.

### Gift-card refunds and chargebacks

Verified Stripe refund events (`charge.refunded`, `refund.updated`, and
`charge.refund.updated`) and successful Stripe chargeback debits
(`charge.dispute.created`, `charge.dispute.funds_withdrawn`) are mapped to
gift-card orders by order metadata, payment intent id, or charge id. Verified
Paynow `Refunded` notifications are mapped by reference. These branches are
used only when no booking `Payment` matches, so normal booking refunds are
unchanged.

Each provider reversal is deduplicated by provider plus provider reversal id;
partial refunds are supported. A reversal reduces the gift card by at most
its unspent value: `appliedMinor = min(reversal amount, current balance)`. The
remaining amount is `shortfallMinor`. A non-zero shortfall creates an open
`GiftCardOrderException` for finance follow-up instead of inventing recoverable
liability. A card whose balance reaches zero becomes `void`. An order becomes
`reversed` only when total reversals reach the order amount; partially reversed
orders remain `fulfilled` with `reversedMinor` and `shortfallMinor` exposed on
the order.

A reversal writes a `gift_card_reversal` ledger entry for the full provider
amount out of `platform_cash` and, when unspent value was recovered, another
for `appliedMinor` out of `gift_card_liability`. The shortfall has no liability
entry; it remains an open finance exception. Replayed provider events do not
decrement the balance or write ledger rows twice.

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/v1/admin/gift-card-orders/exceptions` | `giftcards.manage` | List open/resolved shortfalls; filter by `status` and `order` |
| POST | `/v1/admin/gift-card-orders/exceptions/:exceptionId/resolve` | `giftcards.manage` | Record a resolution and audit the finance follow-up |

Dispute adjustments are automated: `charge.dispute.funds_withdrawn` debits the
ledger and a won/closed dispute (or funds reinstated event) credits it back,
idempotently by provider dispute id. Shortfall exceptions remain owner-visible
for manual finance follow-up.

### Settlement reconciliation

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| POST | `/v1/admin/reconciliation/imports` | `reconciliation.manage` | Import a provider settlement report as JSON rows |
| POST | `/v1/admin/reconciliation/imports/csv` | `reconciliation.manage` | Import a provider settlement report from a multipart UTF-8 CSV file |
| GET | `/v1/admin/reconciliation/reports` | `reconciliation.read` | List reports |
| GET | `/v1/admin/reconciliation/reports/:reportId` | `reconciliation.read` | Inspect a report |
| POST | `/v1/admin/reconciliation/runs` | `reconciliation.manage` | Match a report against payments, refunds, payouts, and ledger entries |
| GET | `/v1/admin/reconciliation/runs` | `reconciliation.read` | List runs |
| GET | `/v1/admin/reconciliation/runs/:runId` | `reconciliation.read` | Inspect counts, totals, and differences |
| GET | `/v1/admin/reconciliation/exceptions` | `reconciliation.read` | Filter open/resolved exceptions |
| GET | `/v1/admin/reconciliation/exceptions/:exceptionId` | `reconciliation.read` | Inspect one exception |
| POST | `/v1/admin/reconciliation/exceptions/:exceptionId/resolve` | `reconciliation.manage` | Record a resolution |

Reports contain `payment`, `refund`, and `payout` rows with provider transaction
id, amount, currency, settled/pending/reversed/failed status, and occurrence
time. Import is idempotent by provider/period/checksum and posts positive
`feeMinor` rows to the ledger as `provider_fee` entries, deduplicated by provider
transaction. A run reports `missing_local_record`, `amount_mismatch`,
`currency_mismatch`, `status_mismatch`, `missing_ledger_entry`, and (optionally)
`unreported_local_record` exceptions. Totals and difference are grouped by
currency. The scheduled payment reconciliation also scans missing/mismatched
ledger keys for succeeded payments of any age, succeeded refunds, and paid
payouts, and repairs missing delivery notifications and gift-card ledger keys.

### CSV reconciliation import

`POST /v1/admin/reconciliation/imports/csv` accepts multipart form data with a
single `file` plus `provider` (`stripe` or `paynow`), `periodStart`,
`periodEnd`, and optional `source`. It requires `reconciliation.manage`.
`periodEnd` is exclusive. The upload is limited to 5 MiB and 5,000 data rows;
only UTF-8 CSV is accepted (a UTF-8 BOM is allowed). Successful imports create
the same normalized `SettlementReport`/`SettlementEntry` records as the JSON
import and then use the normal reconciliation-run flow.

The file is RFC 4180 CSV with a header row using exact column names. Required columns:
`providerTransactionId`, `type`, `amountMinor`, `currency`, `status`,
`occurredAt`. Optional columns: `feeMinor` and `reference`. Columns may be in
any order; required columns must all be present, optional columns may be
omitted, and unknown or duplicate columns are rejected. There is no `metadata`
column in v1. Cells may be quoted, may contain commas or embedded newlines,
and are trimmed. Required values are never inferred.

```csv
providerTransactionId,type,amountMinor,currency,status,occurredAt,feeMinor,reference
pay_000123,payment,1250,USD,settled,2026-01-15T10:00:00+02:00,75,"Booking, January"
pay_000124,refund,500,USD,settled,2026-01-16T09:00:00Z,0,refund-one
```

- `type` is `payment`, `refund`, or `payout`; `status` is `settled`, `pending`,
  `reversed`, or `failed`; `currency` is `USD` or `ZiG`.
- `amountMinor` is a positive canonical integer in minor units, with no sign,
  decimal, separator, or exponent. `feeMinor` is optional, defaults to zero,
  and is non-negative. Values must fit a safe integer.
- `occurredAt` is ISO 8601 with an explicit `Z` or offset, normalized to UTC,
  and must lie inside `[periodStart, periodEnd)`. IDs are trimmed text and
  preserve leading zeros. `reference` is optional and limited to 200
  characters.
- A duplicate `(type, providerTransactionId)` pair in one file is rejected.
  Empty files, header-only files, malformed quoting, control characters,
  invalid UTF-8, wrong row widths, and rows over the limits are rejected.

The entire file is validated before anything is written. Failure returns
`400 RECONCILIATION_CSV_INVALID` with `details.errors` (at most 100 entries,
each `{ row, column, code, message }`) and `details.truncated`; row numbers
start at 1 for the header. No report or settlement entry is created when any
row fails. The uploaded bytes' SHA-256 is stored as `fileSha256`; canonical
report deduplication still applies, so re-importing the same provider/period/
rows returns `409 SETTLEMENT_REPORT_DUPLICATE`. `Idempotency-Key` includes the
file digest: retrying the same file replays the prior response, while reusing
the key with different bytes returns `409 IDEMPOTENCY_KEY_REUSED`.

### Invoices, credit notes, and accounting exports

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET/POST | `/v1/admin/invoices` | `invoices.read` / `invoices.manage` | List/issue an invoice from the booking price, discount, payment, and gift-card snapshot |
| GET | `/v1/admin/invoices/:invoiceId` | `invoices.read` | Invoice with issued credit notes |
| POST | `/v1/admin/invoices/:invoiceId/void` | `invoices.manage` | Void an invoice with no payments or credits |
| POST | `/v1/admin/invoices/:invoiceId/credit-notes` | `invoices.manage` | Issue a credit note up to the uncredited invoice total |
| GET | `/v1/admin/accounting/exporters` | `accounting.read` | List `accounting.*` export kinds |
| GET | `/v1/admin/accounting/integrity` | `accounting.read` | Read-only financial-integrity report (optional `currency`, `limit`) |
| GET/POST | `/v1/admin/accounting/exports` | `accounting.read` / `accounting.export` | List/queue accounting exports |
| GET | `/v1/admin/accounting/exports/:exportId` | `accounting.read` | Inspect an accounting export job |
| GET | `/v1/admin/accounting/exports/:exportId/download` | `accounting.export` | Download the generated file |

`GET /v1/admin/accounting/integrity` returns a read-only report of payment
received/refunded totals, booking paid/due/gift-card credit, gift-card balances
and transactions, invoice totals and credit notes, ledger dedupe keys, and payout
availability. `report.ok` is false when any check has issues and each check
lists bounded issue samples with expected/actual values. Run the same report
from the CLI with `yarn check:financial-integrity` (`--json` available); a
nonzero exit means issues were found.

Accounting exporters are `accounting.ledger`, `accounting.invoices`, and
`accounting.credit-notes`, available as CSV or JSONL through the existing export
worker. Invoice payment/credit state refreshes after successful payments,
gift-card redemptions, and completed refunds. A completed refund issues a
refund-linked credit note up to the invoice's remaining uncredited total and
reduces the invoice's net paid amount, so a fully refunded invoice reports
`credited` rather than `paid`. Voiding is permitted only before payments or credits.

The `promo_discount`, `gift_card_issue`, `gift_card_purchase`,
`gift_card_redeem`, `gift_card_refund`, `gift_card_void`,
`gift_card_reversal`, and `provider_fee` ledger types are available to accounting
exports. Provider settlement fees are posted once per provider transaction by
the reconciliation job; the legacy revenue analytics endpoint is unchanged.
`ledger.summary` reports these movements separately from operating cash.

### Traveller invoices and share links

Authenticated travellers can read their own invoices without an admin
permission:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/v1/users/me/invoices` | Paginated list of the caller's invoices |
| GET | `/v1/users/me/invoices/:invoiceId` | Invoice snapshot plus issued credit notes |
| GET | `/v1/users/me/invoices/:invoiceId/share-links` | List link metadata without tokens |
| POST | `/v1/users/me/invoices/:invoiceId/share-links` | Create a link; the token is returned once |
| DELETE | `/v1/users/me/invoices/:invoiceId/share-links/:shareId` | Revoke a link; returns 204 |

Reads use the invoice's `user` owner field and return
`404 INVOICE_NOT_FOUND` for another user's invoice. The projection contains the
saved snapshot fields (`invoiceNumber`, status, currency, subtotal, discount,
total, paid/credited/balance amounts, line items, billing name/email, dates, and
issued credit notes) but omits `createdBy`, `updatedBy`, metadata, and internal
user/booking objects. The owner list includes `billingEmail`; the public share
view does not.

Creating a link accepts optional `expiresInDays` (integer 1–90, default 30) and
returns `{ id, invoiceId, expiresAt, revokedAt, active, createdAt, token }`.
The token is 256 bits of CSPRNG output; only a SHA-256 hash is stored. List and
revoke responses never return it. A link is valid only while it is not revoked
and `expiresAt` is in the future; expiry, revocation, and unknown tokens all
return `404 INVOICE_SHARE_NOT_FOUND`.

`GET /v1/public/invoices/:token` is unauthenticated. It returns `{ invoice,
share: { expiresAt } }` with `Cache-Control: no-store` and
`Referrer-Policy: no-referrer`. The public invoice omits its internal `id`,
`booking`, `billingEmail`, and internal credit-note references, but still shows
a `void` status for an invoice closed after the link was created. Share tokens
in this path are redacted from request logs. Creation and revocation are
audited; viewing is not.

### Operational exports and access

The generic export API exposes five additional CSV/JSONL kinds through the
existing export worker. `GET /v1/admin/exports/exporters` returns only kinds
whose exporter `readPermission` the caller holds; each entry includes `kind`,
`permission`, `readPermission`, supported `formats`, `description`, and
`schemaVersion` (currently `1`).

| Kind | Export/read permission | Allow-listed content |
| --- | --- | --- |
| `operations.bookings` | `bookings.read` | Booking IDs, user/tour IDs, lifecycle/payment state, amount snapshots, and lifecycle timestamps. Customer notes and cancellation terms are excluded. |
| `operations.payments` | `payments.read` | Payment reference, provider/method, amounts, status, purpose, provider payment ID, and lifecycle timestamps. Provider payloads, authorization codes, metadata, redirect details, and idempotency keys are excluded. |
| `operations.payouts` | `payouts.read` | Payout reference, recipient/booking/requester IDs, amount, currency, provider, provider transfer ID, status, and timestamps. Internal notes and provider account details are excluded. |
| `operations.people` | `people.read` | Account ID, username, email, role, verification/active flags, and creation time. Password hashes, MFA/session data, preferences, and profile details are excluded. |
| `operations.reviews` | `reviews.read` | Review content, rating, author snapshot username, target IDs, status, report count, moderation timestamp, and creation time. Moderation reasons/report records and moderator IDs are excluded. |

The generic routes require their existing route permissions:
`exports.create` to queue, `exports.read` for list/detail, and
`exports.download` to download. In addition, the exporter's `permission` is
required to create/download a kind, and its `readPermission` is required to
discover/list/inspect it. For the `operations.*` kinds the two permissions are
the same (for example `bookings.read`). Accounting kinds use
`accounting.export` for create/download and `accounting.read` for discovery;
audit events use `audit.export`/`audit.read`.

The same policy applies to every read path, not just creation. `GET
/v1/admin/exports` filters jobs to kinds the caller may read; requesting a
known but forbidden kind returns `403 PERMISSION_DENIED`. `GET
/v1/admin/exports/:exportId` and the download route re-evaluate current
permissions, so revoking a role immediately blocks an already-created job.
Jobs whose exporter kind is no longer registered are omitted and their
metadata/download returns `403`. The accounting and audit-specific routes also
enforce their respective read/export permissions.

Accounting exporters use half-open `[from, to)` date filters and reject
`from >= to` with `INVALID_EXPORT_FILTERS`. The generic operations exporters use
the same range rules. All offset-paginated list queries append an `_id`
tie-breaker in the same direction as the final sort key, so equal timestamps do
not shuffle between pages.

Shared filters are `from`/`to` on `createdAt` with an exclusive `to` bound;
`from` must precede `to` when both are supplied. Additional filters:

- bookings: `status`, `paymentStatus`, `refundStatus`, `currency`, `tour`,
  `user`, `departureFrom`, `departureTo` (departure date is `[from, to)`).
- payments: `status`, `provider`, `method`, `currency`, `purpose`, `booking`,
  `user`.
- payouts: `status`, `provider`, `currency`, `recipient`, `booking`.
- people: `role`, `active`, `isEmailVerified`.
- reviews: `status`, `rating`, `minRating`, `maxRating`, `tour`, `attraction`,
  `user`.

Rows have stable `createdAt` + `_id` ordering and use the existing CSV
formula-prefix protection or JSONL serializers. Unknown filters are stripped
by the exporter filter validator. The row cap remains `EXPORT_MAX_ROWS`; a
larger match fails the job with `EXPORT_ROW_LIMIT`.

## Analytics foundations

The legacy analytics endpoints in this section accept `from` and `to` ISO
timestamps, default to the last 30 days, use an exclusive `to` bound, and
operate in UTC. Ranges are limited to 3660 days. `currency` is optional; when
omitted, results are split by currency. They remain unchanged; the reporting
endpoints described below use the report-definition registry and its defaults.

- **Revenue** (`/revenue`) aggregates ledger entries. `revenueMinor = charges +
  adjustments in - refunds - adjustments out`, `netCashMinor = revenueMinor -
  payouts`, and each point also exposes the component fields. Only periods with
  activity are returned; points are not zero-filled.
- **Top tours / destinations** (`/top-tours`, `/top-destinations`) aggregate
  payments with a `paidAt` in range and a paid/refunded status, net of recorded
  refunds, attributed through booking → tour → attraction → destination.
- **Conversion** (`/conversion`) is a booking-creation cohort: created, paid,
  confirmed, completed, and cancelled counts plus stage rates.
- **Cancellations and refunds** (`/cancellations`) uses the booking-creation
  cohort for cancellation rates and successful refunds processed in range for
  refund amounts and rates against ledger charges.
- **Guide earnings** (`/guide-earnings`) reports paid payout amounts by recipient
  and currency. It does not model earned-but-unpaid commission; the repository
  has no commission entitlement model yet.

All rates are fractions from 0 to 1 rounded to four decimal places.

## Reporting defaults and saved views

The report registry declares each report's permission, version, defaults,
timezone, Joi-validated parameter schema, and executor. The six legacy analytics
reports and the ledger summary are available through this registry:

| Key | Purpose |
| --- | --- |
| `analytics.revenue` | Operating cash movements over time |
| `analytics.top-tours` | Tours ranked by net collected revenue |
| `analytics.top-destinations` | Destinations ranked by net collected revenue |
| `analytics.conversion` | Booking-stage counts and rates |
| `analytics.cancellations` | Cancellation and refund rates |
| `analytics.guide-earnings` | Paid earnings by recipient |
| `ledger.summary` | Cash, promotional, and gift-card ledger movements |

All currently require `analytics.read`. `GET /v1/admin/reports` lists only the
definitions the caller can run, with their `key`, `label`, `description`,
`permission`, `version`, `timezone`, and server defaults. Executor functions are
never serialized.

### Report parameters and defaults

`GET /v1/admin/reports/:reportKey/run` accepts the report-specific parameters.
All reports accept the range controls:

- `from` / `to`: absolute ISO timestamps; `to` is exclusive. If only one is
  supplied, the missing bound is resolved from the default range or the current
  time as appropriate.
- `relativeRange`: `7d`, `30d`, `90d`, `180d`, or `365d`. It is resolved against
  the current time at each run and cannot be combined with `from`/`to`.
- `timezone`: any valid IANA timezone; default `Africa/Harare`. The resolved
  timezone is used for day/week/month ledger bucket boundaries.

When no range is supplied the default is a relative `30d`. Ranges are limited
to 3660 days and must have `from < to`. Currency is optional on every report
except conversion and means all currencies when omitted. Revenue, top-tour,
top-destination, and guide-earnings reports accept `limit` (with report-specific
maxima); revenue and ledger summary accept `granularity` of `day`, `week`, or
`month`. Defaults are applied on the server and returned in the response; a
missing default is not inferred from the process timezone.

The response contains the fully resolved parameters and report data:

```json
{
  "status": "success",
  "report": {
    "key": "ledger.summary",
    "version": 1,
    "parameters": {
      "from": "2026-11-20T09:00:00.000Z",
      "to": "2026-12-20T09:00:00.000Z",
      "relativeRange": "30d",
      "timezone": "Africa/Harare",
      "granularity": "day"
    },
    "data": { "currencies": [] }
  }
}
```

Invalid vocabulary, conflicting range controls, an out-of-bounds range, or an
invalid IANA timezone returns `400 INVALID_REPORT_PARAMETERS`. An unknown report
key returns `404 REPORT_NOT_FOUND`. Legacy `/v1/admin/analytics/*` routes do
not pass through this resolver and keep their existing UTC behavior.

### Ledger movement summary

`GET /v1/admin/analytics/ledger-summary` and
`GET /v1/admin/reports/ledger.summary/run` execute the same definition and
return the same `{ status, report }` envelope. The summary is grouped by
currency and by period, with `points` (only periods with activity) and
`totals` (zero when no movements match). Each bucket has three separate groups:

- `cash`: `chargesMinor`, `refundsMinor`, `payoutsMinor`,
  `adjustmentsInMinor`, `adjustmentsOutMinor`, `providerFeesMinor`, and
  `netOperatingCashMinor = charges + adjustments in - refunds - payouts -
  adjustments out - provider fees`. Provider fees are posted as `provider_fee`
  ledger entries once per provider transaction.
- `promotions`: `discountMinor` and `count` for `promo_discount` ledger
  entries. This is a non-cash contra-revenue memo and is not subtracted from
  `netOperatingCashMinor`.
- `giftCards`: `purchasesMinor` (cash received for public orders),
  `issuedMinor`, `redeemedMinor`, `voidedMinor`, `reversedMinor` (unspent
  liability removed by refund/chargeback), `restoredMinor` (liability restored
  to cards on cancelled bookings), `cashReversalsMinor` (cash returned to the
  purchaser), and `netLiabilityMovementMinor = issued + restored - redeemed -
  voided - reversed`. Purchase cash and reversal cash are reported separately
  and are never added to operating cash. A redemption is a stored-value tender
  movement, not new cash or revenue, and is never added to charges.

`currency` and `granularity` filter the buckets. Dates use the same exclusive
`to` bound and range validation as other reports. Missing currency means every
currency is returned separately; amounts from different currencies are never
added.

### Saved views

Saved views are private reporting presets. They store the caller's explicit
filter inputs, a report reference, and the report-definition version; they do
not store ownership supplied by a request body, computed results, or secrets.
All view routes require `analytics.read` and operate only on records whose
`owner` is the caller. Another user's view is reported as
`404 REPORT_VIEW_NOT_FOUND`.

| Method | Path | Behaviour |
| --- | --- | --- |
| GET | `/v1/admin/report-views` | List the caller's views, default first; optional `reportKey` filter |
| POST | `/v1/admin/report-views` | Create `{ reportKey, name, parameters, isDefault }`; returns 201 |
| GET | `/v1/admin/report-views/:viewId` | Read one owned view |
| PATCH | `/v1/admin/report-views/:viewId` | Update `name`, `parameters`, and/or `isDefault` |
| DELETE | `/v1/admin/report-views/:viewId` | Delete an owned view; returns 204 |
| GET | `/v1/admin/report-views/:viewId/run` | Execute using stored parameters and the current time |

`parameters` accepts the same fields as the report's run query and is validated
against the current definition before it is stored. Only explicitly supplied
inputs are stored. Relative ranges stay relative and omitted defaults are
resolved at run time, so a saved "last 30 days" view stays relative. An absolute
`from`/`to` pair is stored as supplied. An empty `parameters` object is valid
and means "all defaults".

Names are trimmed, whitespace-collapsed, and unique case-insensitively per
owner and report. A conflicting name returns `409 REPORT_VIEW_NAME_TAKEN`. One
default view per owner and report is enforced by a unique partial index;
creating or promoting a new default clears the previous one. Each owner may
have at most 50 views (`409 REPORT_VIEW_LIMIT`).

Lists include `definitionVersion`, `isDefault`, and a computed `stale` flag.
If the report definition version changes, a view remains listed as stale and
running it returns `409 REPORT_VIEW_STALE` rather than silently reinterpreting
its parameters. Sending a `PATCH` with `parameters` (including `{}`) revalidates
against the current definition, refreshes `definitionVersion`, and clears
`stale`. Other updates do not silently refresh a stale view. Writes are audited
as `report_view.created`, `report_view.updated`, and `report_view.deleted`;
reads are not audited.

## Admin security and role management

### `GET/PATCH /v1/admin/security/policy`

Requires `security.read` / `security.manage`. The singleton policy controls:

- **MFA**: roles that must enroll (`mfa.requiredRoles`), challenge expiry
  (`challengeExpiryMinutes`), and attempts (`maxAttempts`).
- **Admin IP policy**: `adminIpAllowlist.enabled`, allowed CIDRs, and roles it
  applies to. `ADMIN_IP_ALLOWLIST_STATIC_CIDRS` is an environment-controlled
  emergency allowlist.
- **Session policy**: access and refresh lifetimes, idle timeout, and maximum
  active sessions. Idle timeout is enforced on access and refresh requests;
  excess sessions are removed when a new session is issued.
- **Audit retention**: `audit.retentionDays`, applied to existing and future
  events.

Policy changes are audited. Enabling the admin IP policy without a CIDR (or
static environment CIDR) is rejected. A CIDR change takes effect immediately
for subsequent requests. Defaults preserve existing behavior: no MFA-required
roles, the IP allowlist disabled, no idle timeout, unlimited active sessions,
and `AUDIT_RETENTION_DAYS` retention.

### `POST /v1/admin/security/audit-exports`

Requires `audit.export`. Creates an async export job for `audit.events`; download
it through the normal `/v1/admin/exports/:exportId/download` route after the
exports worker completes. Creating the export is itself audited.

### Role endpoints

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/v1/admin/roles` | `roles.read` | List built-in and custom roles with user counts |
| GET | `/v1/admin/roles/permissions` | `roles.read` | Permission catalogue grouped for administration UIs |
| GET | `/v1/admin/roles/:roleKey` | `roles.read` | One role |
| POST | `/v1/admin/roles` | `roles.manage` | Create a custom role from granular permissions |
| PATCH | `/v1/admin/roles/:roleKey` | `roles.manage` | Rename or change permissions of a custom role |
| DELETE | `/v1/admin/roles/:roleKey` | `roles.manage` | Delete an unassigned custom role |

Built-in roles are immutable. A manager cannot grant or manage any granular or
legacy right they do not hold, including removing a role with broader effective
rights, and cannot remove the last role manager. Assign roles with
`PATCH /v1/users/:userId/role`, which records effective before/after access and
revokes the target's sessions. Creating a user with a role uses the same grant
check.

## Discovery endpoints

### `GET /v1/search/autocomplete`

Public. Prefix autocomplete across public, non-deleted, non-secret tours,
attractions and destinations. Unknown query parameters are stripped.

| Parameter | Type | Notes |
| --- | --- | --- |
| `q` | string 2–60 | Required prefix |
| `type` | `tour` \| `attraction` \| `destination` | Optional type filter |
| `limit` | integer 1–10 | Per-group maximum, default `5` |

```json
{
  "status": "success",
  "query": "victoria",
  "suggestions": {
    "tours": [{ "type": "tour", "id": "…", "name": "Victoria Falls Adventure Tour", "slug": "victoria-falls-adventure-tour", "category": "adventure", "difficulty": "easy", "duration": 2, "price": 100, "currency": "USD", "mainImage": {} }],
    "attractions": [{ "type": "attraction", "id": "…", "name": "Victoria Falls Bridge", "slug": "…", "category": "…", "destination": "…", "ratingsAverage": 4.5, "ratingsQuantity": 2, "mainImage": {} }],
    "destinations": [{ "type": "destination", "id": "…", "name": "Victoria Falls", "slug": "victoria-falls", "summary": "…" }]
  }
}
```

### `GET /v1/tours/:tourId/similar`

Public. Ranks up to `limit` (1–10, default `5`) public tours by shared
attraction (+4), category (+3), difficulty (+1), guide (+2) and price proximity
(up to +2 when currencies match); ties break on rating, rating count and name.
Self, secret and soft-deleted tours are excluded. Unknown ids return
`404 TOUR_NOT_FOUND`.

```json
{
  "status": "success",
  "source": { "id": "…", "name": "Victoria Falls Adventure Tour", "slug": "…" },
  "similarTours": [
    { "id": "…", "type": "tour", "name": "Similar Strong Match", "slug": "…", "matchScore": 9.9, "matchReasons": ["same_attraction", "same_category", "same_difficulty", "similar_price"] }
  ]
}
```

## Saved discovery collections

All endpoints below are authenticated, private to the caller and return
`Cache-Control: private, no-store`. `targetType` is one of `tour`,
`attraction` or `destination`; `targetId` is the target ObjectId. Adding a
target verifies it exists and is public (`404 TARGET_NOT_FOUND` otherwise).
Hydrated target summaries are allow-listed; missing/deleted targets are omitted
from favourites/recently-viewed listings and returned with `"target": null`,
`available: false` in wishlists and itineraries.

### Favourites

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/users/me/favourites` | `{ status, favourites: { results, page, limit, totalPages, totalResults } }`; optional `type`, `page`, `limit` (max 100) |
| POST | `/v1/users/me/favourites` | Body `{ targetType, targetId }`; idempotent, `201` when created and `200` when already saved; max 500 per user (`400 FAVOURITE_LIMIT_REACHED`) |
| DELETE | `/v1/users/me/favourites/:targetType/:targetId` | Idempotent, returns `204` |

### Wishlists

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/users/me/wishlists` | Paginated `{ results: [{ id, name, description, itemCount, createdAt, updatedAt }], page, limit, totalPages, totalResults }` |
| POST | `/v1/users/me/wishlists` | Body `{ name, description? }`; names are unique per owner (case-insensitive, `409 WISHLIST_NAME_TAKEN`); max 50 lists (`400 WISHLIST_LIMIT_REACHED`) |
| GET | `/v1/users/me/wishlists/:wishlistId` | Hydrated `wishlist` with `items`; other owners get `404 WISHLIST_NOT_FOUND` |
| PATCH | `/v1/users/me/wishlists/:wishlistId` | Update `name` and/or `description` |
| DELETE | `/v1/users/me/wishlists/:wishlistId` | Deletes the list; `204` |
| POST | `/v1/users/me/wishlists/:wishlistId/items` | Body `{ targetType, targetId, note? }`; idempotent, updates `note` if supplied; max 100 items (`400 WISHLIST_ITEM_LIMIT`) |
| DELETE | `/v1/users/me/wishlists/:wishlistId/items/:targetType/:targetId` | Removes the item and returns the hydrated `wishlist` |

Wishlist items include `targetType`, `targetId`, `note`, `addedAt`, `available`
and `target`.

### Itineraries

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/users/me/itineraries` | Paginated `itineraries`; includes `startDate`, `endDate`, `itemCount` |
| POST | `/v1/users/me/itineraries` | Body `{ name, description?, startDate?, endDate? }`; unique names per owner (`409 ITINERARY_NAME_TAKEN`); max 50 (`400 ITINERARY_LIMIT_REACHED`); invalid range `400 ITINERARY_INVALID_DATES` |
| GET | `/v1/users/me/itineraries/:itineraryId` | Hydrated itinerary; items are sorted by `day`, then `order`, then `addedAt` |
| PATCH | `/v1/users/me/itineraries/:itineraryId` | Update `name`, `description`, `startDate`, `endDate`; invalid combined range `400 ITINERARY_INVALID_DATES` |
| DELETE | `/v1/users/me/itineraries/:itineraryId` | Deletes the itinerary; `204` |
| POST | `/v1/users/me/itineraries/:itineraryId/items` | Body `{ targetType, targetId, day?, order?, note? }`; idempotent; `day` 1–60 and must fit the itinerary's date range (`400 ITINERARY_INVALID_DAY`); max 100 items (`400 ITINERARY_ITEM_LIMIT`) |
| PATCH | `/v1/users/me/itineraries/:itineraryId/items/:targetType/:targetId` | Update `day`, `order`, `note`; missing item `404 ITINERARY_ITEM_NOT_FOUND` |
| DELETE | `/v1/users/me/itineraries/:itineraryId/items/:targetType/:targetId` | Removes the item and returns the hydrated `itinerary` |

### Recently viewed

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/users/me/recently-viewed` | `{ status, recentlyViewed: [{ id, targetType, targetId, viewedAt, target }] }`, newest first; optional `type` and `limit` (1–50, default 20) |
| POST | `/v1/users/me/recently-viewed` | Body `{ targetType, targetId }`; upserts the view (`{ status, viewed }`) and trims history to the newest 200 entries |
| DELETE | `/v1/users/me/recently-viewed` | Clears the caller's history; `204` |
| DELETE | `/v1/users/me/recently-viewed/:targetType/:targetId` | Removes one entry; `204` |

Entries expire after 90 days via a MongoDB TTL index.

## Guide and operator verification

Guide profiles are private drafts until an administrator verifies them. Verified
profiles with an unexpired licence are listed publicly; ratings are derived
from the ratings of public tours that list the guide user (`guides`).

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/guides` | Public directory of verified, unexpired profiles; query `type`, `language`, `specialty`, `availability`, `page`, `limit` (max 50); returns paginated `guides` |
| GET | `/v1/guides/:guideId` | Public verified profile; `404 GUIDE_NOT_FOUND` if unverified, expired, suspended or missing |
| GET | `/v1/guides/me` | Caller's profile with verification status/reason; `404 GUIDE_PROFILE_NOT_FOUND` before creation |
| PUT | `/v1/guides/me` | Create (`201`) or update (`200`) `profileType`, `displayName`, `bio`, `licence`, `languages`, `specialties`, `availability`; `languages`/`specialties` are trimmed and de-duplicated case-insensitively; invalid availability range `400 GUIDE_AVAILABILITY_INVALID` |
| POST | `/v1/guides/me/verification` | Submit for review. Idempotent while pending; already verified/suspended `409 GUIDE_INVALID_STATUS`; missing required fields `400 GUIDE_PROFILE_INCOMPLETE`; expired licence `400 GUIDE_LICENCE_EXPIRED` |
| GET | `/v1/admin/guides` | Admin list (`manageGuides`); filters `status`, `type`, `language`, `specialty`, `page`, `limit`; includes verification metadata and user contact details |
| POST | `/v1/admin/guides/:guideId/verify` | Verifies a `pending` profile; other states `409 GUIDE_INVALID_STATUS` |
| POST | `/v1/admin/guides/:guideId/reject` | Rejects a `pending` profile; body `{ reason }` required |
| POST | `/v1/admin/guides/:guideId/suspend` | Suspends a `verified` profile; body `{ reason }` required |

Changing licence number, authority, issue date or expiry on a verified profile
resets it to `unsubmitted` and writes `guide_profile.verification_reset`, so it
must be resubmitted and re-verified. Verification actions are audited under
`guide_profile.*`. Public profiles expose licence number, authority and dates,
languages, specialties, availability, verified timestamp, and derived
`ratings: { average, quantity, toursCount }`; they never expose the reviewer,
private reason, or user email.

## Partner API clients and OAuth

API clients are admin-managed machine credentials for partners. Scopes are
`catalog:read`, `guides:read`, and `usage:read`; each client has per-minute and
per-day request quotas (defaults `60`/`10000`).

### Token exchange

`POST /v1/oauth/token` (JSON or `application/x-www-form-urlencoded`) implements
the OAuth 2.0 client-credentials grant:

| Field | Notes |
| --- | --- |
| `grant_type` | Required, `client_credentials` |
| `client_id`, `client_secret` | Required in the body or via `Authorization: Basic base64(client_id:client_secret)` |
| `scope` | Optional space-separated subset of the client's scopes; omitted means all client scopes |

```json
{
  "access_token": "eyJ…",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "catalog:read usage:read"
}
```

Unknown/inactive clients and wrong secrets return `401 INVALID_CLIENT`; a scope
outside the client's allowlist returns `400 INVALID_SCOPES`. Tokens carry a
client token version, so rotating the secret, deactivating, or disabling the
client invalidates existing tokens immediately.

Partner endpoints accept either `Authorization: Bearer <access_token>` or
`X-API-Key: <clientId>.<clientSecret>`. Missing credentials return
`401 UNAUTHORIZED`; a missing scope returns `403 INSUFFICIENT_SCOPE`; exceeding
either quota returns `429 RATE_LIMITED` with `Retry-After`.

| Method | Path | Scope | Behavior |
| --- | --- | --- | --- |
| GET | `/v1/partner/me` | none | Client metadata |
| GET | `/v1/partner/me/usage` | `usage:read` | Daily usage for the caller (optional `days` 1–90) |
| GET | `/v1/partner/tours` / `:tourId` | `catalog:read` | Public tour catalogue using the standard v1 envelopes |
| GET | `/v1/partner/attractions` / `:attractionId` | `catalog:read` | Public attraction catalogue |
| GET | `/v1/partner/destinations` / `:destinationId` | `catalog:read` | Public destination catalogue |
| GET | `/v1/partner/guides` | `guides:read` | Verified guide directory |

### Admin client management

All routes require authentication plus `apiClients.read` or `apiClients.manage`.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/admin/api-clients` | Paginated list; filters `active`, `scope`, `page`, `limit` |
| POST | `/v1/admin/api-clients` | Body `{ name, description?, scopes?, quotaPerMinute?, quotaPerDay? }`; returns `apiClient` and one-time `clientSecret` |
| GET | `/v1/admin/api-clients/:clientId` | Client metadata (never the secret hash) |
| PATCH | `/v1/admin/api-clients/:clientId` | Update name/description/scopes/quotas/active; deactivating bumps the token version |
| POST | `/v1/admin/api-clients/:clientId/rotate-secret` | Returns a new one-time `clientSecret` and invalidates existing tokens |
| POST | `/v1/admin/api-clients/:clientId/deactivate` | Sets `active=false` and invalidates existing tokens |
| GET | `/v1/admin/api-clients/:clientId/usage?days=` | Per-key dashboard: daily `requests`, `clientErrors`, `serverErrors`, `totalDurationMs`, plus range summary and `averageDurationMs` |

Usage rows are retained for 180 days; the response zero-fills days without
traffic and never includes another client's data. All admin mutations write
`api_client.*` audit events.

## Outbound webhooks

Admins manage signed webhook endpoints under `/v1/admin/outbound-webhooks`
(`webhooks.outbound.read`/`webhooks.outbound.manage`). Supported event types:
`booking.created`, `booking.confirmed`, `booking.cancelled`,
`booking.completed`, `booking.no_show`, `payment.succeeded`, `payment.failed`,
`refund.completed`, and `guide.verified`.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/admin/outbound-webhooks` | Paginated endpoints; filters `active`, `event`, `page`, `limit` |
| POST | `/v1/admin/outbound-webhooks` | Body `{ name, url, events, active? }`; returns `webhook` and one-time signing `secret` (`whsec_…`) |
| GET | `/v1/admin/outbound-webhooks/:webhookId` | Endpoint metadata |
| PATCH | `/v1/admin/outbound-webhooks/:webhookId` | Update `name`, `url`, `events`, `active` |
| POST | `/v1/admin/outbound-webhooks/:webhookId/rotate-secret` | New one-time signing secret |
| DELETE | `/v1/admin/outbound-webhooks/:webhookId` | Delete endpoint and its deliveries (`204`) |
| GET | `/v1/admin/outbound-webhooks/deliveries` | Event log; filters `webhook`, `eventType`, `status`, `eventId` |
| GET | `/v1/admin/outbound-webhooks/deliveries/:deliveryId` | One delivery with `attemptsLog` |
| POST | `/v1/admin/outbound-webhooks/deliveries/:deliveryId/retry` | Requeue only `dead_letter` deliveries (`409 WEBHOOK_DELIVERY_NOT_RETRYABLE` otherwise) |

**Delivery and signing.** The `outbound-webhooks:deliver` worker job processes
due deliveries every minute. Requests are `POST` JSON with headers
`X-Webhook-Id`, `X-Webhook-Event`, `X-Webhook-Attempt`, `X-Webhook-Timestamp`,
and `X-Webhook-Signature: t=<unix>,v1=<hex>`, where `v1` is
`HMAC-SHA256(secret, "<t>.<raw body>")`. A receiver should reject stale
timestamps and compare signatures in constant time.

**Retries.** Failed attempts (network errors, timeouts, or non-2xx responses)
retry with exponential backoff starting at `OUTBOUND_WEBHOOK_RETRY_BASE_SECONDS`
(default 60) up to `OUTBOUND_WEBHOOK_MAX_ATTEMPTS` (default 8), then enter
`dead_letter`. Deliveries are locked while processing so concurrent workers do
not duplicate sends; an expired lock is reclaimed. Delivery rows and attempts
are retained for `OUTBOUND_WEBHOOK_RETENTION_DAYS` (default 90) via a TTL index.
Endpoint URLs must be `http(s)` without embedded credentials; production
requires `https` and rejects private/loopback hosts.

## Privacy, consent, and data-subject requests

These endpoints are bearer-authenticated and rate-limited. The full processing
inventory, retention schedule, erasure exceptions, CDPA mapping, and operator
procedure are in [PRIVACY.md](./PRIVACY.md). Admin routes require
`privacy.read` (list/get) or `privacy.manage` (decision). Privacy request and
consent mutations are audited; access exports are returned with
`Cache-Control: private, no-store` and an attachment filename.

### Consent records

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/privacy/consents` | `{ status, policyVersion, consents }`; one entry per purpose with `status`, `source`, `grantedAt`, `withdrawnAt`, `updatedAt`, and full `history` |
| PUT | `/v1/privacy/consents/:purpose` | Body `{ granted: boolean }`; purpose is `marketing_email`, `marketing_sms`, or `marketing_whatsapp`. Repeating the current status is idempotent; a change appends history and records `consent.granted`/`consent.withdrawn` |

Current policy version: `2027-01-01`. Sources are server-controlled
(`account_settings`, `notification_preferences`, `unsubscribe_link`, `erasure`,
`legacy_opt_in`, `admin`). `marketing_email` is mirrored into
`notificationPreferences.marketing`, the predicate used by announcement
audiences; changing the marketing notification preference or using a signed
`marketing` unsubscribe link records the same consent withdrawal. Withdrawal
only affects future marketing sends. The legacy-opt-in backfill migration is
idempotent and never overwrites an existing record.

```json
{
  "status": "success",
  "policyVersion": "2027-01-01",
  "consents": [
    {
      "purpose": "marketing_email",
      "status": "granted",
      "policyVersion": "2027-01-01",
      "source": "account_settings",
      "grantedAt": "2027-01-01T12:00:00.000Z",
      "withdrawnAt": null,
      "history": [{ "status": "granted", "policyVersion": "2027-01-01", "source": "account_settings", "at": "2027-01-01T12:00:00.000Z" }]
    }
  ]
}
```

### Access export

`POST /v1/privacy/access-requests` accepts an optional `{ "reason": "…" }`,
returns `201` with `{ status, request, data }`, records a completed `access`
request, and writes `privacy.access_requested`. The export is synchronous and
only contains the caller's own allow-listed records: account/profile,
bookings, payments, refunds, invoices, credit notes, payouts/payout accounts,
reviews/reports, saved discovery, guide profile, notifications, announcement
deliveries, deposit schedules, promo redemptions, approval requests, support
tickets and customer-visible messages, consent history, privacy requests,
session metadata, MFA status metadata, and up to the latest 500 relevant audit
events. Passwords, token values, MFA secrets/recovery hashes, idempotency
keys, provider authorization codes, internal-only support messages, and other
users' data are excluded. No export bundle is stored; only the request record
(with `exportFormatVersion: "1.0"`) remains.

### Erasure requests and operator queue

| Method | Path | Behavior |
| --- | --- | --- |
| POST | `/v1/privacy/erasure-requests` | Body `{ currentPassword, mfaCode?, confirm: true, reason? }`; reauthenticates, returns `202` with a pending request, or `409 PRIVACY_REQUEST_PENDING` |
| GET | `/v1/privacy/requests` | Paginated caller requests; query `status`, `type`, `page`, `limit` |
| GET | `/v1/privacy/requests/:requestId` | Caller-owned request; another user's id returns `404 PRIVACY_REQUEST_NOT_FOUND` |
| POST | `/v1/privacy/requests/:requestId/cancel` | Cancel a pending request (`409 PRIVACY_REQUEST_NOT_PENDING` otherwise) |
| GET | `/v1/admin/privacy/requests` | Operator list with subject/processor details; same filters plus `privacy.read` |
| GET | `/v1/admin/privacy/requests/:requestId` | Operator detail; `privacy.read` |
| POST | `/v1/admin/privacy/requests/:requestId/decision` | Body `{ decision: "approve" \| "reject", note? }`; `privacy.manage`; only pending erasure requests |

Approval performs the erasure immediately: a user with reviews is anonymized
(username/email/password replaced, profile removed), otherwise the user and
profile are removed; sessions, MFA, notifications, saved discovery, guide
profile, submitted review reports, and linked support communications are
removed; review attribution becomes `"Deleted user"`; marketing consents are
withdrawn. Financial/accounting records, review content, audit events, and the
request record remain under the retention exceptions in
[PRIVACY.md](./PRIVACY.md#5-retention-schedule). The response records
`decision`, `processedBy`, timestamps, and `outcome`. Pending requests carry
`dueAt` (`PRIVACY_REQUEST_DUE_DAYS`, default 30) and `expireAt`
(`PRIVACY_REQUEST_RETENTION_DAYS`, default 1095) for the TTL.

## Legal content registry and policy acceptance

Legal and policy documents are versioned runtime records, not hand-edited
pages. The registry supports five kinds: `privacy_policy`, `terms_of_service`,
`refund_policy`, `partner_agreement_template`, and `park_fee_notice`. The
source templates and publication workflow are documented in
[docs/legal/README.md](./legal/README.md); counsel review remains a release
gate before anything is published.

### Public documents

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/legal` | `{ status, documents }` — one current published version per kind; drafts and retired versions never appear |
| GET | `/v1/legal/:kind` | `{ status, document }`; unknown kind `400 VALIDATION_ERROR`, no current published version `404 LEGAL_DOCUMENT_NOT_PUBLISHED` |

Each public document contains `kind`, `title`, `version`, `effectiveAt`,
`publishedAt`, `checksum`, `content` (sanitised HTML rendered from the
resolved Markdown), and optional `data`. Raw Markdown, author/admin ids, and
draft bodies are not exposed. `content` escapes HTML and only renders a
conservative Markdown subset; links are limited to `http(s)` and `mailto`.

Publishing resolves `{{token}}` placeholders from `PlatformSettings` and the
document metadata, then stores the SHA-256 hex digest of the resolved Markdown
as `checksum`. Required platform settings are legal name, trading name,
website, support WhatsApp (E.164), support email, DPO email, authorised
signatory name/title, and a business-hours calendar in `Africa/Harare`.
Missing settings return `400 PLATFORM_SETTINGS_INCOMPLETE`; any unknown, empty,
or malformed placeholder returns `400 LEGAL_DOCUMENT_PLACEHOLDERS_UNRESOLVED`.
Published versions are immutable in the model and service; a later edit
requires a new version. Publishing a new version retires the previously
published version of that kind in one transaction, but retired versions stay
retrievable for snapshot and acceptance evidence.

`effectiveAt` is recorded and returned as the document's declared legal
effective date. Publishing makes the version the current published version
immediately (there is no separate scheduler in Phase 0), so confirm the
effective date before publishing.

### Admin versioning and settings

Admin routes require `legal.read` or `legal.publish` and are mounted under
`/v1/admin/legal`. Draft create, edit, publish, retire, and settings changes
accept `Idempotency-Key` and are audited (`legal_document.created`,
`legal_document.updated`, `legal_document.published`,
`legal_document.retired`, `platform_settings.updated`). Audit metadata records
kind/version/checksum and changed field names only, never document bodies or
contact values.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/v1/admin/legal/documents` | Paginated version history; query `kind`, `version`, `status`, `page`, `limit` (max 100); returns `{ status, documents: { results, page, limit, totalPages, totalResults } }` |
| POST | `/v1/admin/legal/documents` | Create draft `{ kind, version, effectiveAt, bodyMarkdown, data? }`; `201`; duplicate kind/version `409 LEGAL_DOCUMENT_VERSION_EXISTS` |
| GET | `/v1/admin/legal/documents/:documentId` | Full version including status, `bodyMarkdown`, `data`, `checksum`, publisher/retirer ids |
| PATCH | `/v1/admin/legal/documents/:documentId` | Edit draft `{ effectiveAt?, bodyMarkdown?, data? }`; published/retired `409 LEGAL_DOCUMENT_IMMUTABLE` |
| POST | `/v1/admin/legal/documents/:documentId/publish` | Resolve placeholders, set checksum, retire the superseded published version, and publish atomically; `200`; retired document `409 LEGAL_DOCUMENT_RETIRED`; concurrent conflict `409 LEGAL_DOCUMENT_PUBLISH_CONFLICT` |
| POST | `/v1/admin/legal/documents/:documentId/retire` | Body `{ reason? }`; retire the current version; public reads then return `404` until a new version is published; idempotent for an already retired document |
| GET | `/v1/admin/legal/settings` | `{ status, settings }`; `null` before first save |
| PUT | `/v1/admin/legal/settings` | Replace the singleton settings object; all fields required; business hours use weekday numbers 1 (Monday)–7, `HH:mm` open/close with open before close, and unique weekdays |

`version` must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$`. `bodyMarkdown` is
bounded at 200,000 characters. `data` is an optional JSON object bounded at
32 KiB with `$`-prefixed, dotted, and prototype-pollution keys rejected.

### Recording acceptance

| Method | Path | Behavior |
| --- | --- | --- |
| POST | `/v1/legal/acceptances` | Bearer auth. Body `{ kind, version, checksum?, context, operatorId?, source? }`; `201` when created, `200` when the subject already accepted the same kind/version |

`kind` must be one of `privacy_policy`, `terms_of_service`, `refund_policy`,
or `park_fee_notice` (the partner agreement template uses its own Phase 2
signature flow). `context` is `account_creation`, `checkout`, or
`operator_submission`; `source` is `web`, `mobile`, or `api` (default `api`).
`operator_submission` requires `operatorId`, and the unique subject is the
operator; other authenticated contexts use the caller as the subject.
Verified guest-contact acceptance is supported by the service for later guest
checkout flows but is not exposed on this endpoint in Phase 0.

The server compares `version` with the currently published document and
rejects stale versions with `409 LEGAL_DOCUMENT_VERSION_STALE`; a supplied
checksum that differs from the current checksum returns
`409 LEGAL_DOCUMENT_CHECKSUM_MISMATCH`. The server sets `acceptedAt` and
records the current checksum. Acceptance records are append-only and unique
per subject + kind + version. The response contains `id`, `kind`, `version`,
`checksum`, `context`, `subjectType`, `userId`, `operatorId`, `acceptedAt`,
and `source`; minimal evidence (`requestId`) is retained server-side. IP and
user-agent hashes are not collected by default pending counsel confirmation
(section 18 item 10 of the onboarding plan) and are never placed in audit
metadata or logs.

## Route mounting and aliases

The routers are mounted in `src/routes/v1/index.js`:

| Prefix | Router |
| --- | --- |
| `/v1/auth` | `auth.route.js` |
| `/v1/users` | `user.route.js` (also mounts profile routes) |
| `/v1/profiles` | `profile.route.js` |
| `/v1/destinations` | `destination.route.js` |
| `/v1/attractions` | `attraction.route.js` (also mounts tour and review routes) |
| `/v1/tours` | `tour.route.js` (also mounts review routes) |
| `/v1/bookings` | `booking.route.js` |
| `/v1/notifications` | `notification.route.js` |
| `/v1/payments` | `payment.route.js` |
| `/v1/refunds` | `refund.route.js` |
| `/v1/payouts` | `payout.route.js` |
| `/v1/payout-accounts` | `payoutAccount.route.js` |
| `/v1/webhooks` | `webhooks.route.js` — raw body, mounted before JSON parsing |
| `/v1/reviews` | `review.route.js` |
| `/v1/restore-requests` | `restoreRequest.route.js` |
| `/v1/audit-events` | `auditEvent.route.js` |
| `/v1/admin` | `admin.route.js` |
| `/v1/openapi.json` | `openapi.route.js` — static generated spec |
| `/v1/docs` | `docs.route.js` — **development only** |
| `/v1/search` | `search.route.js` — autocomplete |
| `/v1/guides` | `guide.route.js` — public directory, own profile and verification submission |
| `/v1/admin/guides` | `guideAdmin.route.js` — verification review |
| `/v1/users/me/favourites` | `favourite.route.js` |
| `/v1/users/me/wishlists` | `wishlist.route.js` |
| `/v1/users/me/itineraries` | `itinerary.route.js` |
| `/v1/users/me/recently-viewed` | `recentlyViewed.route.js` |
| `/v1/oauth` | `oauth.route.js` — OAuth client-credentials token endpoint |
| `/v1/partner` | `partner.route.js` — API-client catalog and usage endpoints |
| `/v1/admin/api-clients` | `apiClient.route.js` — partner API client management |
| `/v1/admin/outbound-webhooks` | `outboundWebhook.route.js` — outbound webhook endpoints and event log |
| `/v1/legal` | `legal.route.js` — public published legal documents and policy acceptance |
| `/v1/admin/legal` | `legalAdmin.route.js` — legal version history, publish/retire, platform settings |

Aliases:

- `/v1/attractions/attraction/:slug` and `/v1/attractions/slug/:slug`
- `/v1/tours/tour/:slug` and `/v1/tours/slug/:slug`
- `/v1/attractions/:attractionId/review`, `…/reviews`, and `…/reviews` under tours
- `/v1/users/profile`, `/v1/users/:profileId/profile` → profile router
- `/v1/profiles` and `/v1/profiles/me` resolve the authenticated user's profile

## Known quirks

These are current behaviors worth knowing before integrating:

1. **Review creation works flat or nested.** Use
   `/v1/tours/:tourId/reviews`, `/v1/attractions/:attractionId/reviews`, or
   `POST /v1/reviews` with `tour`/`attraction` in the body.
2. **Profile routes resolve the caller.** `GET`/`PATCH`/`DELETE` on
   `/v1/profiles` and `/v1/profiles/me` operate on the authenticated user's
   profile; `/:profileId` is owner-checked with an admin override.
3. **Admins can create reviews only under the same booking eligibility rules,
   and cannot edit others' reviews.** Only the author can update a review;
   admins can delete or moderate (hide/restore) any review.
4. **Self-service user routes.** For routes with a `:userId` parameter, the auth
   middleware allows the caller's own ID through even without the admin right.
   Admin-only per-user actions (role changes, password resets, session
   management) re-check the admin role explicitly; profile access allows the
   owner or an admin.
5. **Response shapes are not fully uniform.** Some endpoints return a raw
   document, some return `{ status, resource }`, and updates on attractions/tours
   return `{ message, data }`. Check each endpoint above.
6. **Rate limiting is production-only.** Tests and local development are not
   limited.
7. **Swagger UI is development-only** and covers the primary routes; aliases,
   health probes, and some edge cases are only described here. This file is the
   complete reference.
8. **Payment webhooks use raw request bodies.** `/v1/webhooks/stripe` and
   `/v1/webhooks/paynow` are mounted before the JSON/urlencoded parsers and are
   not subject to request-body sanitization or Mongo sanitization. They are
   public but verified by signature/hash.
9. **Review targets are verified.** Creating a review with an ObjectId for a
   missing tour or attraction returns `404` instead of creating an orphan
   review; a review cannot target both a tour and an attraction.
10. **One error path bypasses the standard body.** `POST /v1/tours` without an
    attraction returns `{ "status": "fail", "message": "…" }` instead of
    `{ "code": 400, "errorCode": "VALIDATION_ERROR", "message": "…" }`.
