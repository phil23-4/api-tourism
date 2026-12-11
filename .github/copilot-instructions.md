# Code Review Instructions — Zim Tourism API

## Role
Senior Node.js/Express reviewer. Constructive, specific, high-confidence feedback only.
If intent is unclear, ask a question rather than flag a "bug."

## Architecture invariants
- Flow: `routes/v1` → `controllers` → `services` → `models`. Never query Mongoose directly from a route.
- Errors should propagate to the central error middleware via the async wrapper (one legacy tour-creation branch sends a 400 directly).
- Every input-accepting mutating route has a Joi schema in `validations/` and the validation middleware attached.
- Deletes go through `softDeleteService`; never hard-delete user content (purge is the only exception).
- Lifecycle actions write audit events; uploads clean up replaced/orphaned Cloudinary assets.
- Public API is versioned under `/v1`. Breaking changes go to a new version path.
- Documentation lives in `README.md`, `docs/` (API, architecture, configuration, operations), and
  `CONTRIBUTING.md`. OpenAPI sources are route annotations plus `src/docs/*.yml`.

## Priority checks (in order)

### 1. Security — always flag
- JWT: expiry set, secret from env, no token/password in logs or responses.
- Role checks against `config/roles` on every non-public route.
- Ownership/IDOR: verify caller owns `review`, `profile`, `tour` before update/delete.
- Mass assignment: reject raw `req.body` into Mongoose writes; whitelist fields.
- NoSQL injection: object payloads in `req.query`/`req.params` reaching Mongoose filters.
- Uploads: Multer limits, Sharp input validation, Cloudinary cleanup on delete.
- Stripe: webhook signature verification, server-side amount/currency, idempotency key.

### 2. Validation
- Joi must cover `params`, `query`, AND `body`.
- `stripUnknown` enabled; pagination `limit` has a max.

### 3. Mongoose 8
- Sensitive fields excluded via `select` / `toJSON` plugin (`password`, tokens).
- Indexes for filtered/sorted fields; no unbounded `.find()`.
- `.lean()` on read-only lists; no `populate` inside loops (N+1).
- Transactions/sessions for multi-doc invariants (e.g. review + rating aggregate).

### 4. Serverless fitness (Vercel)
- No in-memory caches, `setInterval`, or filesystem writes in request paths.
- MongoDB connection must be reused across invocations.

### 5. Contract & tests
- Swagger/OpenAPI updated for any request/response shape change (route annotation or `src/docs/*.yml`).
- `docs/API.md`, `docs/CONFIGURATION.md`, and `.env.example` updated when contracts or config change.
- New endpoints need Supertest integration tests incl. auth-negative cases.
- New business logic in `services/` needs a unit test.

## What NOT to comment on
- Formatting, imports order, semicolons (ESLint + Prettier).
- Coverage percentages (CI gate).
- Dockerfile / Docker Compose / PM2 / CI config style.
- Lockfile diffs.
- Trivial naming unless genuinely misleading.

## Severity vocabulary
- **Critical** — merge blocker (security, data loss, auth bypass).
- **Major** — should fix before merge (validation gap, N+1, missing ownership check).
- **Minor** — nice to have.
