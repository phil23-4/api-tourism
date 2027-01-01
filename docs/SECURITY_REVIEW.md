# Security Review — Authentication, Uploads, CORS, and Proxy Configuration

- **Review date:** 2027-01-01
- **Baseline:** `master` at `8b86708` (Bundle C merged), plus the Bundle D
  hardening change described in Finding F-1
- **Scope:** bearer-token authentication and authorization, refresh sessions
  and MFA, upload handling, CORS policy, and the trusted-proxy/HTTP edge
  configuration
- **Status:** Repository review complete. Deployment-specific evidence and the
  formal launch-gate sign-off remain release-owner actions; see
  [Open launch-gate items](#open-launch-gate-items).

## Method

This was a static review of the application, configuration, infrastructure
definitions, examples, and the tests that exercise them. It did not use live
staging or production traffic, and it does not replace a penetration test or an
operator's deployment verification. Every control below names the source that
implements it and the test that guards it where one exists. Findings were
triaged by impact; the one code hardening change is marked fixed.

## Summary

| Area | Result | Primary evidence |
| --- | --- | --- |
| Authentication and authorization | No bypass found in repository code | [auth.js](../src/middlewares/auth.js), [passport.js](../src/config/passport.js), [securityPolicy.service.js](../src/services/securityPolicy.service.js), [auth.service.js](../src/services/auth.service.js) |
| Session and token handling | Rotating refresh tokens, reuse detection, immediate session revoke, password-change invalidation | [token.service.js](../src/services/token.service.js), [sessions.test.js](../tests/integration/sessions.test.js), [sessionPolicy.test.js](../tests/integration/sessionPolicy.test.js) |
| Uploads | Byte-validated images, bounded size/count/pixels, permissioned routes, compensation cleanup | [upload.service.js](../src/services/upload.service.js), [multer.js](../src/utils/multer.js), [upload.test.js](../tests/unit/middlewares/upload.test.js), [upload.service.test.js](../tests/unit/services/upload.service.test.js) |
| CORS | Allowlisted in production, wildcard rejected, credentials disabled, bearer-only auth | [app.js](../src/app.js), [config.js](../src/config/config.js), [config.test.js](../tests/unit/config/config.test.js) |
| Proxy and HTTP edge | Explicit proxy hop count, timeouts, body limits, TLS redirect, header hardening | [httpServer.js](../src/utils/httpServer.js), [staging-stack.ts](../infra/lib/staging-stack.ts), [reverse-proxy-limits.example.nginx.conf](../deploy/reverse-proxy-limits.example.nginx.conf) |
| Secrets and config | Production ignores repository `.env`; managed secret-store injection; safe production guards; one canonical template | [runtimeSecrets.js](../src/config/runtimeSecrets.js), [runtimeSecrets.test.js](../tests/unit/config/runtimeSecrets.test.js), [productionTemplate.test.js](../tests/unit/config/productionTemplate.test.js), [docsConfiguration.test.js](../tests/unit/config/docsConfiguration.test.js) |

## Authentication and authorization

- **Bearer-only API authentication.** JWTs are extracted only from the
  `Authorization: Bearer` header; the JWT strategy pins `algorithms: ['HS256']`
  and validates the configured issuer/audience when present. Authentication
  never uses cookies, so cookie-based CSRF does not apply. CORS also keeps
  `credentials: false`. See
  [passport.js](../src/config/passport.js) and [app.js](../src/app.js).
- **Access-token binding.** An access token must have type `access`. Its `pwdAt`
  claim must match the account's `passwordChangedAt`, and a token with a `sid`
  claim must reference a stored, unblacklisted, unexpired refresh session owned
  by the same user. Revoking that session therefore invalidates the access
  token immediately. See [passport.js](../src/config/passport.js) and the
  session-revocation tests in [sessions.test.js](../tests/integration/sessions.test.js).
- **Refresh rotation and reuse detection.** Refresh tokens are stored per
  session; each refresh atomically rotates the stored token. A lost rotation
  race within the configured grace window does not revoke the winner, while a
  reused token outside that window revokes only the affected session family.
  Concurrent refresh, logout, and admin-revoke races are covered in
  [sessions.test.js](../tests/integration/sessions.test.js). Idle timeout and
  maximum-session limits are covered in
  [sessionPolicy.test.js](../tests/integration/sessionPolicy.test.js).
- **Password changes and reset.** Password reset and authenticated password
  change revoke existing sessions before writing the new password, so a failed
  password write leaves the old password usable but cannot preserve a stolen
  session; a successful write invalidates old access tokens through `pwdAt`.
  Email change requires re-authentication and revokes other sessions after
  confirmation. See [auth.service.js](../src/services/auth.service.js) and
  [emailChange.test.js](../tests/integration/emailChange.test.js).
- **Password storage and login behavior.** Passwords are bcrypt-hashed with a
  configured cost constrained to 10–15 (default 10). Unknown accounts still run
  a dummy bcrypt comparison, and passwords over the 72-byte bcrypt boundary are
  rejected. See [config.js](../src/config/config.js),
  [auth.service.js](../src/services/auth.service.js), and the password tests
  in [authHardening.test.js](../tests/integration/authHardening.test.js).
- **MFA and admin controls.** TOTP follows RFC 6238 and supports versioned
  encryption keys, previous-key verification, and recovery codes. Production
  requires MFA for the admin role even if an older stored policy omitted it.
  The authentication middleware enforces the configured admin IP allowlist and
  MFA enrollment, and writes an audit event when an IP is denied. See
  [mfa.js](../src/utils/mfa.js), [secretBox.js](../src/utils/secretBox.js),
  [securityPolicy.service.js](../src/services/securityPolicy.service.js),
  [auth.js](../src/middlewares/auth.js), and
  [mfa.test.js](../tests/unit/utils/mfa.test.js).
- **Authorization.** Routes call `auth(requiredRight)` and/or `authorize(...)`;
  required rights are resolved server-side from the user's role/permission
  set, and self-scoped user routes check ownership. Production config rejects
  mock payment/notification providers and placeholder secrets. See
  [auth.js](../src/middlewares/auth.js), [role.service.js](../src/services/role.service.js),
  and the role/session integration suites.
- **Credential-attempt throttling.** Login, registration, password reset,
  restore, upload, authenticated API, sensitive email, and expensive-operation
  routes have distinct rate limiters. Credential-sensitive limiters key on
  normalized account (or authenticated user id) **and** client IP, and use the
  shared MongoDB counter store (with an optional Redis store) so limits hold
  across API instances. Exponential account/IP backoff adds a second layer.
  See [rateLimiter.js](../src/middlewares/rateLimiter.js),
  [authHardening.test.js](../tests/integration/authHardening.test.js), and
  [rateLimitCounter.js](../src/utils/rateLimitCounter.js).
- **Other credential-bearing routes.** Partner API clients use bcrypt-hashed
  secrets, scoped bearer/API-key auth, per-client quotas, and token-version
  invalidation on rotation/deactivation. Metrics scraping requires a bearer or
  `X-Metrics-Token` token compared in constant time; production refuses to
  enable metrics without a token. See [apiClient.service.js](../src/services/apiClient.service.js),
  [metrics.js](../src/observability/metrics.js), and
  [config.test.js](../tests/unit/config/config.test.js).

## Uploads

- **Bounded parsing.** Multer stores files in memory, not on local disk, with a
  5 MB per-file limit and a 9-file cap for content uploads; profile photos are
  capped at 4 MB. Uploaded names and storage paths never reach the filesystem.
  See [multer.js](../src/utils/multer.js) and
  [profile.route.js](../src/routes/v1/profile.route.js).
- **Route ordering.** Upload routes authenticate and authorize first, then
  apply `uploadLimiter`, then parse multipart fields, then run Joi validation,
  and only after validation upload validated bytes to Cloudinary. Invalid
  requests therefore do not create external assets. See the route chains in
  [tour.route.js](../src/routes/v1/tour.route.js),
  [attraction.route.js](../src/routes/v1/attraction.route.js),
  [destination.route.js](../src/routes/v1/destination.route.js),
  [profile.route.js](../src/routes/v1/profile.route.js), and
  [media.route.js](../src/routes/v1/media.route.js).
- **Byte-level image validation.** `sharp` decodes the actual bytes and rejects
  non-images, unsupported formats (only JPEG/PNG/GIF/WebP are allowed), files
  without dimensions, and images over 50 million pixels (a decompression-bomb
  bound). The client-supplied MIME type is only a first filter. Cloudinary is
  called with `resource_type: image` and an explicit `allowed_formats` list.
  See [upload.service.js](../src/services/upload.service.js) and
  [upload.service.test.js](../tests/unit/services/upload.service.test.js).
- **Compensation and cleanup.** Failed multi-file uploads delete already
  uploaded assets; document updates remove replaced assets, and failed database
  writes/the media orphan job clean up unreferenced assets after a grace
  period. Cleanup never turns a successful database write into an API failure.
  See [upload.js](../src/middlewares/upload.js),
  [upload.test.js](../tests/unit/middlewares/upload.test.js), and
  [media.test.js](../tests/integration/media.test.js).
- **CSV import.** Reconciliation CSV upload requires the `reconciliation.manage`
  permission and an expensive-operation limiter. It uses a bounded parser
  (5,000 rows, 4,096 characters per cell, rejected control characters) and
  strict column/type/enum validation. The server parses values as data and does
  not execute cell content. See
  [reconciliationCsv.js](../src/utils/reconciliationCsv.js),
  [reconciliation.route.js](../src/routes/v1/reconciliation.route.js), and
  [reconciliationCsv.test.js](../tests/integration/reconciliationCsv.test.js).
- **Residual dependency risk.** Image decoding depends on the pinned `sharp`/
  libvips dependency and the digest-pinned container base. Production audit,
  Trivy image scanning, SBOM generation, and CodeQL run in CI; the base image
  and dependency updates must remain part of the release process.

## CORS

- **Production allowlist.** In production, allowed origins default to
  `CLIENT_URL`; `CORS_ORIGINS` may supply a comma-separated list of `http(s)`
  origins. A wildcard is rejected at startup in production, and a malformed
  origin fails config validation. Development and test intentionally allow `*`.
  See [config.js](../src/config/config.js) and
  [config.test.js](../tests/unit/config/config.test.js).
- **No ambient credentials.** CORS sets `credentials: false`; authentication
  uses bearer tokens, not cookies. A wildcard origin therefore never grants a
  browser the ability to send a user's ambient credentials. Requests without
  an `Origin` header (server-to-server) are allowed, as expected for an API.
- **Narrow exposure.** Only `X-Request-Id`, `X-Deletion-Batch-Id`, and
  `Idempotent-Replayed` are exposed to browsers. Disallowed browser origins are
  rejected before route handling, and preflight is handled by the same CORS
  policy. See [app.js](../src/app.js).

## Proxy and HTTP edge

- **Explicit proxy trust.** `TRUST_PROXY` is an integer 0–10 with default `0`;
  Express trusts proxy headers only when it is greater than zero. The staging
  ECS stack sets `TRUST_PROXY=1` behind its Application Load Balancer. Leaving
  it at `0` for direct connections prevents clients from spoofing
  `X-Forwarded-For`; setting it larger than the real proxy chain has the same
  risk, so the deployed value must match the topology. This is documented in
  [CONFIGURATION.md](./CONFIGURATION.md) and
  [OPERATIONS.md](./OPERATIONS.md#proxy-and-cors-checks).
- **TLS and ALB hardening.** The staging stack terminates TLS on the HTTPS
  listener with an ACM certificate, redirects HTTP to HTTPS, drops invalid
  headers, and sets an idle timeout above the API's request timers. See
  [staging-stack.ts](../infra/lib/staging-stack.ts).
- **Edge example.** The nginx example forwards `X-Forwarded-For`,
  `X-Forwarded-Proto`, and `X-Request-Id`, applies a request-rate zone, caps
  request bodies at 6 MB (for multipart overhead above the 5 MB image limit),
  and sets proxy timeouts above the API's own timeouts. Tune it to the deployed
  `HTTP_*` values. See
  [reverse-proxy-limits.example.nginx.conf](../deploy/reverse-proxy-limits.example.nginx.conf).
- **Application HTTP limits.** The Node server applies explicit request,
  header, keep-alive, and header-count limits from `HTTP_*` config; Express
  limits JSON/urlencoded/webhook bodies and urlencoded parameter count. Tests
  cover both the limits and the refusal of a header timeout longer than the
  request timeout. See [httpServer.js](../src/utils/httpServer.js),
  [config.test.js](../tests/unit/config/config.test.js), and
  [httpServer.test.js](../tests/unit/config/httpServer.test.js).
- **Headers and payload hygiene.** Helmet sets security headers (including
  HSTS, CSP, and `X-Content-Type-Options`); `x-powered-by` is disabled; gzip is
  enabled. Mongo operator sanitization applies to ordinary requests. Payment
  webhooks are mounted as raw bodies before the JSON parser so Stripe/Paynow
  signature verification sees the exact bytes, and they are excluded from
  object sanitization (Finding F-1). See [app.js](../src/app.js).
- **Probe and metrics endpoints.** `/health` and `/ready` are unauthenticated
  liveness/readiness endpoints and expose only status, uptime/database state,
  timestamps, and request ids. `/metrics` is disabled by default; when enabled
  in production it requires a secret token, and `/health`/`/ready` responses do
  not include metrics data. See [health.controller.js](../src/controllers/health.controller.js)
  and [metrics.js](../src/observability/metrics.js).
- **Request logging.** Morgan redacts sensitive query parameters (tokens,
  passwords, API keys, signatures, and capability values) and invoice
  capability tokens in path segments. See [morgan.js](../src/config/morgan.js)
  and [morgan.test.js](../tests/unit/config/morgan.test.js).

## Secrets and configuration baseline

- **Production has no repository `.env` dependency.** `config.js` skips dotenv
  when `NODE_ENV=production` and hydrates credentials from injected environment
  variables or `SECRETS_DIR` / `<NAME>_FILE` secret-store files. Tests prove
  that production ignores `DOTENV_CONFIG_PATH` and boots from `SECRETS_DIR`
  without a repository `.env`. See [config.js](../src/config/config.js),
  [runtimeSecrets.js](../src/config/runtimeSecrets.js), and
  [runtimeSecrets.test.js](../tests/unit/config/runtimeSecrets.test.js).
- **Safe production validation.** Production rejects short/placeholder
  `JWT_SECRET`, requires an MFA encryption key distinct from the JWT secret,
  rejects wildcard CORS, requires `METRICS_TOKEN` when metrics are enabled,
  and rejects mock payment/notification providers. See
  [config.js](../src/config/config.js) and
  [config.test.js](../tests/unit/config/config.test.js).
- **Single reviewed template.** [`.env.example`](../.env.example) is the local
  development/test template and
  [`deploy/production.env.example`](../deploy/production.env.example) is the
  only canonical production template. The stale `.env.production.example` was
  removed; `docsConfiguration.test.js` checks every schema variable is
  documented and every template variable is documented and (for production)
  known to the config schema. See [CONFIGURATION.md](./CONFIGURATION.md) and
  [docsConfiguration.test.js](../tests/unit/config/docsConfiguration.test.js).
- **Build context and runtime user.** `.dockerignore` excludes `.env` and
  `.env.*` (except the example), the image runs as the non-root `node` user,
  and the Node base image is pinned by digest. CI enforces production audit,
  generated-contract drift, lint, tests, and container scanning. See
  [.dockerignore](../.dockerignore) and
  [deployment.test.js](../tests/unit/config/deployment.test.js).

## Findings and dispositions

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| F-1 | Low (CPU amplification) | `express-mongo-sanitize` ran over every request body, including the raw `Buffer` mounted for payment webhooks. Buffers have no operator keys to strip, but the sanitizer walked each byte before the signature check, allowing an unauthenticated caller to force avoidable work on up to the 1 MB webhook body limit. | **Fixed in Bundle D.** The sanitizer is skipped for `/v1/webhooks` (and the raw webhook mount remains before JSON parsing). Regression test: [requestSanitize.test.js](../tests/unit/middlewares/requestSanitize.test.js). Existing payment webhook suites verify the raw-body signature flow. |
| F-2 | Operational | Rate limits and the admin IP allowlist depend on `TRUST_PROXY` matching the real proxy chain. A value that is too low collapses clients into the proxy IP; one that is too high lets clients spoof `X-Forwarded-For`. | Mitigated by the numeric 0–10 validation, default `0`, staging stack `TRUST_PROXY=1`, operator checks in [OPERATIONS.md](./OPERATIONS.md#proxy-and-cors-checks), and the launch-gate staging smoke. Verify the deployed value during release. |
| F-3 | Residual | JWT signing uses one symmetric HS256 secret shared by all API replicas. Compromise of that secret allows token forgery. | Accepted for the single-API topology; the secret is injected from the managed store, has a minimum length/placeholder guard, and is covered by the credential rotation runbook. Revisit if a separately trusted token issuer is introduced. |

No critical or high-severity auth, upload, CORS, or proxy defect was found in the
reviewed repository code. F-2 and the items below are deployment/operator
verification work, not known code defects.

## Open launch-gate items

These are tracked in [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md) and
remain open until the operator records evidence:

- Staging smoke test: login, refresh, verified-email flow, one read, one
  protected write, one upload, and one soft delete + restore.
- Production backup taken and a restore drill completed, plus rollback
  rehearsal for the current image and the latest migration.
- Live secrets rotated from every example/default value.
- `/ready` alerting and on-call ownership live.
- Load test at 2× expected launch traffic.
- The formal `VAL-3` go/no-go decision (date, attendees, waivers, evidence
  links, and rollback owner).

## Verification

Commands run for this review on 2027-01-01:

```bash
yarn lint
MONGODB_TEST_URL='mongodb://127.0.0.1:27018/zim_tourism_test?replicaSet=rs0' \
  JWT_SECRET='test-secret-at-least-32-characters-long' npx jest -i --colors=false \
  tests/unit/config/config.test.js \
  tests/unit/config/deployment.test.js \
  tests/unit/config/runtimeSecrets.test.js \
  tests/unit/config/httpServer.test.js \
  tests/unit/config/morgan.test.js \
  tests/unit/services/upload.service.test.js \
  tests/unit/middlewares/upload.test.js \
  tests/unit/middlewares/requestSanitize.test.js \
  tests/unit/utils/mfa.test.js \
  tests/integration/authHardening.test.js \
  tests/integration/sessions.test.js \
  tests/integration/sessionPolicy.test.js \
  tests/integration/emailChange.test.js \
  tests/integration/media.test.js \
  tests/integration/reconciliationCsv.test.js \
  tests/integration/health.test.js
```

The targeted security suites pass on a replica set (16 suites, 120 tests;
transactional tests included), as does the full Jest suite (143 suites, 937
tests). Lint has zero errors. The review itself is a code-and-configuration
review; the live launch-gate items above still require operator evidence
before a production go decision.
