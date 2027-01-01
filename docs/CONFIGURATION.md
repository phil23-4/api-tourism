# Configuration

All configuration is environment-based and validated at startup by
`src/config/config.js` (Joi). A missing or invalid required variable makes the
process exit immediately with `Config validation error: …`.

## Contents

- [How configuration loads](#how-configuration-loads)
- [Environments](#environments)
- [Core variables](#core-variables)
- [Database variables](#database-variables)
- [JWT and token variables](#jwt-and-token-variables)
- [Observability variables](#observability-variables)
- [Notification variables](#notification-variables)
- [Booking variables](#booking-variables)
- [Payment variables](#payment-variables)
- [Email variables](#email-variables)
- [Cloudinary variables](#cloudinary-variables)
- [Seed and script variables](#seed-and-script-variables)
- [Example files](#example-files)
- [Validation rules](#validation-rules)

## How configuration loads

1. In development/test, `dotenv.config()` loads `.env` from the repository root
   (not `.env.local`, `.env.development`, or the current working directory).
   The test harness sets `DOTENV_CONFIG_PATH` to `tests/fixtures/empty.env`, so
   Jest does not load the developer's `.env`; test settings must come from the
   process environment. **Production skips dotenv entirely** and never reads a
   repository `.env` file.
2. In production, credentials come from the platform's managed secret store as
   runtime environment variables, or from secret-store-mounted files via
   `SECRETS_DIR` (default `/run/secrets`) or an explicit `<NAME>_FILE` path.
   Existing process environment values win over files. Only names on the
   credential allowlist are read from files; the allowlist covers MongoDB,
   JWT/MFA, payments, SMTP, Cloudinary, Twilio/WhatsApp, metrics, and Sentry.
3. The whole environment is validated with Joi. Unknown variables are allowed
   (`.unknown()`), so unrelated platform variables are safe.
4. The resulting values are exported from `config.js` under typed namespaces
   (`config.mongoose`, `config.jwt`, `config.softDelete`, `config.cloud`,
   `config.stripe`, `config.email`) and used everywhere else — never read
   `process.env` directly in application code.

`NODE_ENV` must be exactly `production`, `development`, or `test`. `yarn dev`
sets `development`, Jest sets `test`, and the production platform/release image
sets `production`. The production image also defaults to production. Standalone
scripts (`seed-zimbabwe`, `purge-deleted`, `reconcile-soft-deletes`, backfills)
load `config.js` directly, so they need `NODE_ENV` passed in the command:

```bash
NODE_ENV=development yarn seed:zimbabwe
NODE_ENV=production node scripts/purge-deleted.js
```

Leave `NODE_ENV` unset in `.env` for normal local use; `yarn dev` and Jest set it.
The local dev/test Compose overlays inject `.env` and set `NODE_ENV` explicitly,
so for `yarn docker:test` point `MONGODB_TEST_URL` at the Compose MongoDB
service (for example `mongodb://mongodb:27017/zim_tourism_test`). The production
Compose file does not read `.env` and has no bundled database.

## Environments

| Environment | Typical command | Notes |
| --- | --- | --- |
| `development` | `yarn dev` | Swagger UI at `/v1/docs`; no rate limiting; verbose logs; stack traces in errors |
| `test` | `yarn test` | Requires `MONGODB_TEST_URL` ending in `_test`; database is wiped between tests; logging and rate limits disabled |
| `production` | Released container digest on managed platform | Rate limiting enabled; docs disabled; generic `500` messages; `info`+ logs; no repository `.env` |

The API needs **one** MongoDB URL. `MONGODB_URL` takes precedence over
`MONGODB_ATLAS_URL`; in `test` mode, `MONGODB_TEST_URL` is used by the test
harness (`MONGODB_URL` is only a fallback if it also ends with `_test`) and may be
omitted.

## Runtime secrets in production

Production does not read `.env`. The managed container platform injects
credentials from its secret store as environment variables at task start, or
mounts them as files under `SECRETS_DIR` (default `/run/secrets`). File names are
the lower-cased variable names, for example `/run/secrets/jwt_secret` or
`/run/secrets/mongodb_url`; an explicit `<NAME>_FILE` path overrides the
directory. Existing environment values take precedence, and an explicitly
configured `NAME_FILE` that is missing or empty fails startup.

Credentials covered by file loading: `MONGODB_URL`, `MONGODB_ATLAS_URL`,
`JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `MFA_ENCRYPTION_PREVIOUS_KEYS`,
`SMTP_PASSWORD`, `MAILTRAP_TOKEN`, `CLOUD_API_KEY`, `CLOUD_API_SECRET`, `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `PAYNOW_INTEGRATION_ID`, `PAYNOW_INTEGRATION_KEY`,
`TWILIO_AUTH_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `METRICS_TOKEN`, and `SENTRY_DSN`.
Do not put production credentials in a committed `.env`; the reviewed template is
[`deploy/production.env.example`](../deploy/production.env.example). The rotation
runbook is in [OPERATIONS.md](./OPERATIONS.md#credential-rotation-runbook).

## Core variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes | — | `production`, `development`, or `test` |
| `PORT` | No | `3000` | HTTP port |
| `CLIENT_URL` | No | `http://localhost:3000` | Frontend origin used in reset-password, verification, and account-restore links |
| `PUBLIC_API_URL` | No | `http://localhost:<PORT>/v1` | Public base URL of the API; used for provider webhook defaults |
| `CORS_ORIGINS` | No | `*` (dev/test); `CLIENT_URL` (production) | Comma-separated browser origins allowed by CORS |
| `TRUST_PROXY` | No | `0` | Number of reverse proxies in front of Express; set `1` behind nginx/ALB/PaaS |
| `SECRETS_DIR` | No | `/run/secrets` in production | Directory of lowercase credential files read at startup; an explicit `<NAME>_FILE` overrides the directory |
| `OPENAPI_SERVER_URL` | No | `http://localhost:<PORT>/v1` | Server URL embedded in `docs/openapi.json` |
| `SHUTDOWN_TIMEOUT_MS` | No | `10000` | Graceful shutdown grace period before a forced exit |
| `HTTP_REQUEST_TIMEOUT_MS` | No | `30000` | Maximum time to receive a complete HTTP request |
| `HTTP_HEADERS_TIMEOUT_MS` | No | `15000` | Maximum time to receive request headers; must not exceed request timeout |
| `HTTP_KEEP_ALIVE_TIMEOUT_MS` | No | `5000` | Idle keep-alive timeout for HTTP connections |
| `HTTP_MAX_HEADERS_COUNT` | No | `200` | Maximum number of request headers |
| `HTTP_BODY_LIMIT` | No | `1mb` | Maximum JSON, urlencoded, and webhook body size (`b`, `kb`, `mb`) |
| `HTTP_PARAMETER_LIMIT` | No | `1000` | Maximum urlencoded parameters per request |

CORS behavior:

- `development` and `test` allow any origin.
- `production` allows only `CLIENT_URL` unless `CORS_ORIGINS` is set.
- `CORS_ORIGINS` accepts a comma-separated list of `http(s)` origins. A `*`
  origin is allowed only outside production and is rejected at startup in
  production.
- Requests without an `Origin` header (server-to-server, curl) are always
  allowed.

`TRUST_PROXY` is the number of proxies in front of Express. Set it to `1` behind
one nginx/ALB/PaaS proxy so `req.ip`, rate limits, and logs use the client IP.
Leave it at `0` when clients connect directly. Do not set it to a value larger
than the real proxy chain, or clients can spoof `X-Forwarded-For`.

`HTTP_REQUEST_TIMEOUT_MS`, `HTTP_HEADERS_TIMEOUT_MS`, `HTTP_KEEP_ALIVE_TIMEOUT_MS`,
`HTTP_MAX_HEADERS_COUNT`, and `HTTP_BODY_LIMIT` are applied explicitly to the
Node HTTP server and Express body parsers. Keep proxy/ALB header, read, and
write timeouts slightly above the API values; see the example edge configuration
in [deploy/reverse-proxy-limits.example.nginx.conf](../deploy/reverse-proxy-limits.example.nginx.conf).
Upload routes still enforce their own 5 MB/image checks.

## Database variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `MONGODB_URL` | One of the three | — | Primary MongoDB URI |
| `MONGODB_ATLAS_URL` | One of the three | — | Atlas fallback, used when `MONGODB_URL` is empty |
| `MONGODB_TEST_URL` | For tests | — | Dedicated test database; the database name **must** end with `_test` |
| `MONGODB_CONNECT_RETRIES` | No | `5` | Total connection attempts at startup (≥ 1) |
| `MONGODB_CONNECT_RETRY_DELAY_MS` | No | `5000` | Delay between connection attempts (≥ 0) |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | No | `5000` | Server selection timeout per attempt |
| `DELETED_RETENTION_DAYS` | No | `90` | How long soft-deleted records remain restorable before purge |
| `AUDIT_RETENTION_DAYS` | No | `365` | Audit-event lifetime (TTL index) |
| `PRIVACY_REQUEST_DUE_DAYS` | No | `30` | Target response window for a data-subject access or erasure request |
| `PRIVACY_REQUEST_RETENTION_DAYS` | No | `1095` | Retention of privacy request records (TTL `expireAt`) |
| `MFA_ISSUER` | No | `Zim Tourism` | Issuer label in generated TOTP `otpauth` URIs |
| `MFA_ENCRYPTION_KEY` | Yes in production | JWT secret in dev/test | Independent key used to encrypt TOTP secrets and key recovery-code hashes; production requires at least 32 characters and rejects the JWT secret |
| `MFA_ENCRYPTION_KEY_ID` | No | `v1` | Version id embedded in new MFA ciphertext and recovery-code hashes |
| `MFA_ENCRYPTION_PREVIOUS_KEYS` | No | — | JSON object of `{ id: key }` previous MFA keys for rotation verification |
| `BCRYPT_COST` | No | `10` | bcrypt cost factor (10–15); production minimum target 10 |
| `ADMIN_IP_ALLOWLIST_STATIC_CIDRS` | No | — | Comma-separated CIDRs always allowed when the admin IP policy is enabled (break-glass path) |
| `BULK_OPERATION_MAX_ITEMS` | No | `1000` | Maximum targets resolved for one bulk action |
| `APPROVAL_DEFAULT_TTL_HOURS` | No | `24` | Default lifetime of a four-eyes approval request |
| `EXPORT_RETENTION_DAYS` | No | `7` | How long completed export files remain downloadable |
| `EXPORT_MAX_ROWS` | No | `100000` | Default row cap for an export; exporters may set a lower cap |
| `EXPORT_LEASE_SECONDS` | No | `300` | Per-job export worker lease; expired processing jobs become reclaimable after this |
| `WORKER_LEASE_SECONDS` | No | `60` | Worker job lease TTL; renewed while active and reclaimed after expiry. Set below external HTTP timeouts where practical |
| `WORKER_INPROCESS_ENABLED` | No | `true` | Run due scheduled jobs from the API process itself. Job leases keep this safe alongside an external cron and multiple API instances; set `false` to rely only on the cron entry point |
| `WORKER_INPROCESS_INTERVAL_SECONDS` | No | `60` | Delay between in-process worker cycles after the previous cycle finishes |
| `MEDIA_ORPHAN_GRACE_HOURS` | No | `24` | Minimum age of an unreferenced media asset before orphan cleanup can delete it |
| `OAUTH_ACCESS_TOKEN_MINUTES` | No | `60` | Lifetime of OAuth client-credentials access tokens |
| `API_CLIENT_DEFAULT_QUOTA_PER_MINUTE` | No | `60` | Default per-minute request quota for new partner API clients |
| `API_CLIENT_DEFAULT_QUOTA_PER_DAY` | No | `10000` | Default per-day request quota for new partner API clients |
| `OUTBOUND_WEBHOOK_RETRY_BASE_SECONDS` | No | `60` | Base delay for exponential outbound webhook retries |
| `OUTBOUND_WEBHOOK_MAX_ATTEMPTS` | No | `8` | Delivery attempts before an outbound webhook delivery is dead-lettered |
| `OUTBOUND_WEBHOOK_TIMEOUT_MS` | No | `10000` | Per-attempt HTTP timeout for outbound webhook deliveries |
| `OUTBOUND_WEBHOOK_RETENTION_DAYS` | No | `90` | Retention window for outbound webhook delivery records |
| `REDIS_URL` | No | — | Optional `redis://` or `rediss://` URL; enables Redis rate-limit store, discovery cache, and session-listing cache with MongoDB fallback |
| `REDIS_CACHE_TTL_SECONDS` | No | `30` | TTL for cached discovery responses when Redis is configured |
| `REDIS_SESSION_CACHE_SECONDS` | No | `15` | TTL for the optional session-listing cache |
| `DB_PASSWORD` | No | — | Declared for legacy tooling; **not used by application code** |

Runtime behavior:

- On startup, `src/index.js` retries `mongoose.connect` up to
  `MONGODB_CONNECT_RETRIES` times, waiting
  `MONGODB_CONNECT_RETRY_DELAY_MS` between attempts.
- After connecting, it awaits `model.init()` for every model so unique, 2dsphere,
  and TTL indexes exist before the process listens.
- The app never uses a test database in production. The test harness prefers
  `MONGODB_TEST_URL` but falls back to `MONGODB_URL` when its database name also
  ends in `_test`; `tests/utils/setupTestDB.js` refuses any other database and
  refuses to run unless `NODE_ENV=test`.

## JWT and token variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `JWT_SECRET` | Yes | — | HMAC signing secret; production requires ≥ 32 characters and rejects sample values |
| `JWT_ISSUER` | No | — | When set, tokens are signed with and verified against this issuer |
| `JWT_AUDIENCE` | No | — | When set, tokens are signed with and verified against this audience |
| `JWT_ACCESS_EXPIRATION_MINUTES` | No | `30` | Access-token lifetime |
| `JWT_REFRESH_EXPIRATION_DAYS` | No | `30` | Refresh-token lifetime |
| `JWT_RESET_PASSWORD_EXPIRATION_MINUTES` | No | `10` | Reset-password token lifetime |
| `JWT_VERIFY_EMAIL_EXPIRATION_MINUTES` | No | `60` | Email-verification and email-change token lifetime. Verification mail is sent immediately, so this leaves room for slow relays and for the recipient to open the message |
| `JWT_REFRESH_ROTATION_GRACE_SECONDS` | No | `10` | Bounded window for a simultaneous refresh loser to be distinguished from token reuse (0–300 seconds) |

The same reset-password expiration is used for account-restore tokens. Tokens are
`HS256`; changing `JWT_SECRET` invalidates every issued token. In production the
secret must be at least 32 characters and must not be one of the documented
sample values; startup fails otherwise.

## Observability variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `METRICS_ENABLED` | No | `false` (reviewed production template: `true`) | Expose Prometheus metrics at `/metrics` |
| `METRICS_TOKEN` | When metrics are enabled in production | — | Bearer token for `/metrics`; minimum 16 characters; production rejects placeholders |
| `OTEL_ENABLED` | No | `false` (reviewed production template: `true`) | Enable OpenTelemetry tracing; production requires an OTLP endpoint when enabled |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | When OTEL enabled in production | OTel exporter default outside production | OTLP/HTTP trace endpoint |
| `OTEL_SERVICE_NAME` | No | `zim-tourism-api` | `service.name` resource attribute |
| `OTEL_SAMPLE_RATE` | No | `0.1` | Root trace sampling ratio (0–1) |
| `SENTRY_DSN` | Enabled by reviewed production template | — | Enables Sentry errors, OpenTelemetry trace export, and Winston log forwarding when set; production rejects placeholder DSNs |
| `SENTRY_ENVIRONMENT` | No | `NODE_ENV` | Sentry environment tag |
| `RELEASE` | Set by release platform | `zim-tourism-app@1.0.0` | Release attached to Sentry events and traces; production rejects placeholder values |

`/metrics` is disabled by default and returns `404` when disabled. In production,
enabling it without `METRICS_TOKEN` fails startup. Scrapers must send
`Authorization: Bearer $METRICS_TOKEN` (or `X-Metrics-Token`). Each scrape
re-measures MongoDB readiness (`zim_tourism_database_ready`) rather than relying
on a prior `/ready` request. The reviewed production template sets
`METRICS_ENABLED=true`, `OTEL_ENABLED=true`, placeholder `SENTRY_DSN` and
`RELEASE` values, and an explicit collector endpoint; replace those values in
the managed secret store before deploying. See [monitoring/README.md](../monitoring/README.md) for
Prometheus, alert, Alertmanager, probe, and dashboard setup.

Tracing starts before Express and Mongoose load, so HTTP and MongoDB calls are
instrumented. Health, readiness, and metrics requests are excluded from incoming
HTTP traces. Sentry is optional: when `SENTRY_DSN` is set, 5xx errors are
captured, the OpenTelemetry traces are also exported to Sentry, and Winston logs
are forwarded to Sentry Logs. A DSN starts the OpenTelemetry pipeline even when
`OTEL_ENABLED` is false; `OTEL_SAMPLE_RATE` controls sampling for both trace
destinations.

## Notification variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NOTIFICATION_MAX_ATTEMPTS` | No | `5` | Attempts before an outbox item is dead-lettered |
| `NOTIFICATION_BATCH_SIZE` | No | `100` | Maximum outbox items processed per worker run |
| `NOTIFICATION_RETRY_BASE_SECONDS` | No | `60` | Base for exponential retry backoff |
| `NOTIFICATION_LOCK_TIMEOUT_MINUTES` | No | `10` | Age after which a stale `processing` lock is recovered |
| `UNSUBSCRIBE_TOKEN_MINUTES` | No | `60` | Lifetime of a signed unsubscribe link; links are single-use |
| `REMINDER_HOURS_BEFORE_DEPARTURE` | No | `24` | Send a departure reminder within this many hours of the start date |
| `REVIEW_REQUEST_DELAY_HOURS` | No | `24` | Request a review this many hours after a booking is completed |
| `NOTIFICATIONS_MOCK` | No | `false` | Use deterministic SMS/WhatsApp adapters; rejected in production |
| `SMS_ENABLED` | No | `false` | Enable the opt-in SMS channel |
| `SMS_PROVIDER` | No | `twilio` | SMS provider adapter |
| `SMS_DEFAULT_COUNTRY_CODE` | No | `+263` | Country code applied to local mobile numbers |
| `TWILIO_ACCOUNT_SID` | For SMS | — | Twilio account SID |
| `TWILIO_AUTH_TOKEN` | For SMS | — | Twilio auth token |
| `TWILIO_SMS_FROM` | For SMS | — | Twilio sender number |
| `WHATSAPP_ENABLED` | No | `false` | Enable the opt-in WhatsApp channel |
| `WHATSAPP_ACCESS_TOKEN` | For WhatsApp | — | Meta Cloud API access token |
| `WHATSAPP_PHONE_NUMBER_ID` | For WhatsApp | — | Meta Cloud API phone-number id |
| `WHATSAPP_API_URL` | No | `https://graph.facebook.com/v20.0` | Meta Graph API base URL |

The scheduler runs `notifications:schedule` (in-process by default, or through
`scripts/run-worker.js`) to enqueue due reminders and review requests;
`notifications:send` sends the outbox.
Email uses the SMTP variables below. SMS and WhatsApp are opt-in per user and are
disabled unless the matching `*_ENABLED` flag and provider credentials are set.
Booking/payment API requests never depend on provider availability.

WhatsApp Cloud API text messages are only accepted inside the customer-service
window. For proactive reminders/review requests, use an approved template in a
later adapter change; this version sends the rendered text payload.

## Booking variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `BOOKING_HOLD_MINUTES` | No | `15` | Minutes a pending booking holds departure capacity |
| `BOOKING_FREE_CANCELLATION_HOURS` | No | `48` | Hours before departure when the refund policy applies |
| `BOOKING_REFUND_PERCENTAGE` | No | `100` | Percentage refunded when cancellation is inside the free window |

These defaults are snapshotted on each booking, so changing them does not alter
existing bookings. Tour prices are major-unit numbers; bookings store minor units
and an explicit `USD`/`ZiG` currency.

## Payment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `PAYMENT_HOLD_MINUTES` | No | `30` | How long a pending booking hold is extended while a payment is in flight |
| `PAYMENTS_MOCK` | No | `false` | Use the deterministic in-memory provider. Tests select it automatically; startup fails if enabled in production |
| `PAYMENT_RECONCILE_STALE_MINUTES` | No | `15` | Age at which the reconciliation job re-checks an unfinished payment |
| `PAYMENT_RECONCILE_BATCH_SIZE` | No | `100` | Maximum payments/refunds per reconciliation run (1–1000) |
| `PAYMENT_WEBHOOK_RETENTION_DAYS` | No | `90` | Retention for processed webhook event ids used for replay protection |
| `PAYMENTS_ALLOW_MANUAL_REFUNDS` | No | `true` | Allow pending refunds on rails without an automated refund API (Paynow) |
| `STRIPE_SECRET_KEY` | For Stripe | — | Stripe secret key; required for card payments and Stripe Connect payouts |
| `STRIPE_WEBHOOK_SECRET` | For Stripe webhooks | — | Signing secret for `/v1/webhooks/stripe` |
| `STRIPE_CAPTURE_METHOD` | No | `automatic` | `automatic` charges immediately; `manual` authorizes and requires `POST /v1/payments/:id/capture` |
| `STRIPE_SUPPORTED_CURRENCIES` | No | `USD` | Comma-separated currencies offered by the Stripe adapter |
| `STRIPE_CONNECT_COUNTRY` | No | `ZW` | ISO country for Stripe Connect Express payout accounts |
| `STRIPE_CONNECT_REFRESH_URL` | No | `CLIENT_URL` + `/payouts/onboarding/refresh` | Where Stripe returns when an onboarding link expires |
| `STRIPE_CONNECT_RETURN_URL` | No | `CLIENT_URL` + `/payouts/onboarding/complete` | Where Stripe returns after onboarding |
| `PAYNOW_INTEGRATION_ID` | For Paynow | — | Paynow integration id |
| `PAYNOW_INTEGRATION_KEY` | For Paynow | — | Paynow integration key used to sign and verify hashes |
| `PAYNOW_RESULT_URL` | For Paynow | `PUBLIC_API_URL` + `/webhooks/paynow` | Public API URL Paynow posts status updates to; must be internet-reachable |
| `PAYNOW_RETURN_URL` | No | `CLIENT_URL` | Where the customer returns after paying |
| `PAYNOW_BASE_URL` | No | `https://www.paynow.co.zw/interface` | Paynow interface base URL |
| `PAYNOW_SUPPORTED_CURRENCIES` | No | `USD,ZiG` | Comma-separated currencies offered by the Paynow adapter |

Without Stripe/Paynow credentials, payment routes return
`503 PAYMENT_PROVIDER_NOT_CONFIGURED`; the rest of the API still starts. In
`test`, the mock provider is selected automatically and no gateway network calls
are made. `PAYMENTS_MOCK=true` is rejected in production.

Stripe webhooks must point at `POST /v1/webhooks/stripe` and Paynow result URL at
`POST /v1/webhooks/paynow`. Both routes read the raw body before JSON parsing, so
do not place a body-rewriting proxy in front of them. See
[OPERATIONS.md](./OPERATIONS.md#payments-and-webhooks) for the provider setup
checklist.

## Email variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `SMTP_HOST` | For email features | — | SMTP server host |
| `SMTP_PORT` | For email features | — | SMTP port (usually `587` or `465`) |
| `SMTP_USERNAME` | For email features | — | SMTP username |
| `SMTP_PASSWORD` | For email features | — | SMTP password |
| `EMAIL_FROM` | For email features | — | `From` address on outgoing mail |
| `SMTP_CONNECTION_TIMEOUT_MS` | No | `30000` | Maximum time for DNS, connection and TLS negotiation |
| `SMTP_GREETING_TIMEOUT_MS` | No | `30000` | Maximum wait for the SMTP greeting |
| `SMTP_SOCKET_TIMEOUT_MS` | No | `60000` | Maximum SMTP socket inactivity |
| `MAILTRAP_TOKEN` | No | — | Mailtrap Email API token (Sending permission) |
| `MAILTRAP_CATEGORY` | No | — | Optional label shown per message in the Mailtrap email logs |

Email sending uses the generic SMTP transport by default. An alternative is the
Mailtrap Email API via the `mailtrap` SDK (`MailtrapTransport`): set
`MAILTRAP_TOKEN` (from [Mailtrap API
Tokens](https://mailtrap.io/settings/api-tokens), created with **Sending**
permission) and the API transport takes over; the SMTP variables above are then
ignored. `EMAIL_FROM` must be an address on a domain verified in Mailtrap.
Delivery for every message can be inspected at
https://mailtrap.io/sending/email_logs.

If SMTP is unreachable, the process logs a warning and continues to start;
password-reset, verification, and restore emails will then fail at send time.
Reset, verification, and restore links are all built from `CLIENT_URL`. The test
environment does not connect to SMTP. For local development, use a fake SMTP
inbox such as [Ethereal](https://ethereal.email/create). Auth email is attempted
immediately after the outbox write, so keep the SMTP timeouts bounded; a failed
attempt never fails the auth request.
The connection timeout covers DNS lookup, TCP connection and TLS negotiation,
not only the TCP handshake; do not lower it below a few seconds per network
hop. The defaults (30s / 30s / 60s) tolerate a slow hosted-container handshake.

Two production gotchas:

- **Mailtrap Email Sandbox is capture-only.** `sandbox.smtp.mailtrap.io` accepts
  messages and shows them in the Mailtrap inbox, but it never delivers them to
  the recipient's mailbox. Production must use a live SMTP host with a verified
  sending domain (for Mailtrap Email Sending, `live.smtp.mailtrap.io`, username
  `api`, and an API token with sending permission) and an `EMAIL_FROM` on that
  domain. The sandbox credentials are tied to one sandbox inbox, so a token from
  a different inbox/account cannot read messages sent with them.
- **Auth mail is sent immediately, with the worker as its retry path.**
  Verification, password-reset, restore, and email-change emails are first
  written to the `Notification` outbox. The same request then claims and sends
  that row right away, so it does not wait for a scheduler tick. If SMTP fails
  the request still succeeds; the row stays `pending` and the
  `notifications:send` job retries it with backoff. With
  `WORKER_INPROCESS_ENABLED=true` (the default), the API process runs that job
  every minute after it starts listening. If you disable the in-process
  scheduler, a platform cron must run `node scripts/run-worker.js` every minute;
  without either trigger a failed immediate attempt stays `pending` until you
  intervene. The verification token expires after
  `JWT_VERIFY_EMAIL_EXPIRATION_MINUTES` (60 by default).

Every notification email carries a branded HTML alternative and a plain-text
fallback. The shared layout is mobile-friendly, uses inline styles and
presentation tables, and includes the Zim Tourism wordmark. Text-only templates
published through the notification-template admin receive the same branded
layout; templates with an `html` body keep their authored HTML.

Run `NODE_ENV=production node scripts/diagnose-email.js` (or
`yarn diagnose:email` with the same environment) to check SMTP reachability,
sender domain, the `notifications:send` heartbeat, and recent `auth.*` outbox
rows. Add `--send-test=you@example.com` to send a test message.

## Cloudinary variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `CLOUD_NAME` | For uploads | — | Cloudinary cloud name |
| `CLOUD_API_KEY` | For uploads | — | Cloudinary API key |
| `CLOUD_API_SECRET` | For uploads | — | Cloudinary API secret |
| `CLOUD_PROJECT` | No | — | Declared but not read by the upload service |

Without valid Cloudinary credentials, upload routes fail with an error from the
Cloudinary SDK. Non-upload routes continue to work.

## Seed and script variables

| Variable | Used by | Description |
| --- | --- | --- |
| `SEED_ADMIN_EMAIL` | `scripts/seed-zimbabwe.js` | Assign seeded content to an existing admin instead of the seeded admin |
| `SEED_USER_PASSWORD` | `scripts/seed-zimbabwe.js` | Password for seeded demo users; required, non-default, and at least 12 characters when seeding production |
| `CREATED_BY_USER_ID` | `scripts/backfill-created-by.js` | Alternative to the positional `<adminUserId>` argument |
| `PAYMENT_*` / `PAYNOW_*` | `scripts/reconcile-payments.js` | Read through `config.payments`, like the API |

These are read directly from `process.env` by the scripts, not by `config.js`.
See [OPERATIONS.md](./OPERATIONS.md#seed-data) for usage.

## Example files

There is one reviewed template per environment. Both are checked against
`src/config/config.js` and this document by
`tests/unit/config/docsConfiguration.test.js`:

| File | Use |
| --- | --- |
| [`.env.example`](../.env.example) | Canonical local development/test template. Copy it to a git-ignored `.env` for `yarn dev` or Jest only. |
| [`deploy/production.env.example`](../deploy/production.env.example) | Canonical production template. Copy its values into the managed secret store, never into a committed file. |

Production **does not read any repository `.env` file** (including
`.env.production`, `.env.production.local`, or a copied template). The platform
injects environment variables from its secret store or mounts credential files
under `SECRETS_DIR` / `<NAME>_FILE`; see
[Runtime secrets in production](#runtime-secrets-in-production). The old
`.env.production.example` file was removed because it had drifted from this
document and from config validation; do not recreate or deploy it.

Privacy request timing and retention use `PRIVACY_REQUEST_DUE_DAYS` (default
30) and `PRIVACY_REQUEST_RETENTION_DAYS` (default 1095). The full processing
inventory and retention schedule are in [PRIVACY.md](./PRIVACY.md).

Minimum local setup:

```bash
# NODE_ENV is optional here: `yarn dev` sets development automatically.
PORT=3000
MONGODB_URL=mongodb://127.0.0.1:27017/zim_tourism?replicaSet=rs0
MONGODB_TEST_URL=mongodb://127.0.0.1:27017/zim_tourism_test?replicaSet=rs0
JWT_SECRET=change-me-to-a-long-random-string
```

Test-only override (Jest sets `NODE_ENV=test` automatically):

```bash
MONGODB_TEST_URL=mongodb://127.0.0.1:27017/zim_tourism_test?replicaSet=rs0
JWT_SECRET=test-secret
```

Production notes:

- Use a strong `JWT_SECRET` (≥ 32 random characters), real
  Mongo/SMTP/Cloudinary credentials, and (optionally)
  `JWT_ISSUER`/`JWT_AUDIENCE`. The managed platform/release image sets
  `NODE_ENV=production`.
- Set `CLIENT_URL` to the deployed frontend; reset, verification, and restore
  emails depend on it.
- Set `CORS_ORIGINS` if more than one browser origin calls the API. Without it,
  production allows only `CLIENT_URL`.
- Set `TRUST_PROXY` when running behind a reverse proxy or load balancer.
- Set `OPENAPI_SERVER_URL` before regenerating `docs/openapi.json` for a
  deployed environment; it defaults to localhost.
- Set `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET` or the `PAYNOW_*` credentials
  before accepting payments, and point the provider result URL at the public API
  host. Keep `PAYMENTS_MOCK=false` in production.
- Leave the default `WORKER_INPROCESS_ENABLED=true`, or disable it and run
  `node scripts/run-worker.js` from the platform scheduler every minute; see
  [OPERATIONS.md](./OPERATIONS.md#scheduled-maintenance-jobs).
- Set `METRICS_ENABLED=true` and a random `METRICS_TOKEN` (≥ 16 chars) only
  when Prometheus is configured to scrape `/metrics`.
- Set `OTEL_ENABLED=true` and `OTEL_EXPORTER_OTLP_ENDPOINT` when an OTLP collector
  is available. Set `SENTRY_DSN` to enable error tracking.
- Do not commit `.env` or a filled production template; both are git-ignored.
- Production never reads `.env`: use the managed secret store, or mount files and
  set `SECRETS_DIR`/`NAME_FILE` (see above). The local dev/test Compose overlays
  still read `.env` and point `MONGODB_URL` at the bundled local replica set; the
  production Compose file has no bundled database.

## Backup runner variables (not read by the API server)

These values are injected only into the separate OPS-4 backup/restore platform
task. They are not part of `src/config/config.js` and should never be placed in
the API runtime environment. See the policy in
[deploy/backup-policy.example.json](../deploy/backup-policy.example.json) and
the operator runbook in [OPERATIONS.md](./OPERATIONS.md#backups-and-disaster-recovery).

| Variable | Required | Description |
| --- | --- | --- |
| `BACKUP_MONGODB_URL` | Backup | Dedicated read-only backup-reader MongoDB URL, distinct from the application `MONGODB_URL` user |
| `BACKUP_STATUS_MONGODB_URL` | Recommended | Job-heartbeat writer URL (or `MONGODB_URL` in a platform-approved setup) for the `backup:mongodb` status/alerts |
| `BACKUP_ENCRYPTION_KEY` | Backup/restore | 32-byte key as base64 or 64 hex chars, from the managed secret store; never stored with the archive |
| `BACKUP_ENCRYPTION_KEY_ID` | No | Key generation label recorded in each manifest (default `v1`) |
| `BACKUP_OUTPUT_DIR` | Backup | Separate mounted backup/object-store path outside the repository (default policy retention 35 days) |
| `BACKUP_RETENTION_DAYS` | No | Recorded archive retention hint, default `35` |
| `BACKUP_DESTINATION` | No | Label for the separate backup account/object store in the manifest |
| `BACKUP_MANIFEST` | Restore | Path to the encrypted archive's manifest JSON |
| `RESTORE_DRILL_URL` | Restore | New disposable target whose database name must end in `_restore_drill` |
| `RESTORE_DRILL_KEEP` | No | Set `true` to keep the disposable target for inspection (default drops after verification) |
| `RESTORE_DRILL_SKIP_VERIFY` | No | Diagnostic-only escape hatch for `restore-drill.sh`; never use for a release rehearsal |

`BACKUP_MONGODB_URL`, `BACKUP_STATUS_MONGODB_URL`, and
`BACKUP_ENCRYPTION_KEY` can also be mounted as secret files through
`SECRETS_DIR`/`NAME_FILE`, using the lower-case file names as described above.

## Validation rules

- Empty strings are treated as unset for the Mongo URLs (`empty('')`) and
  `CORS_ORIGINS`.
- `MONGODB_*` values, `CLIENT_URL`, and `NODE_ENV` are validated as URIs/enums.
- `CORS_ORIGINS` entries must be `http(s)` origins; `*` is rejected in production.
- `METRICS_TOKEN` must be at least 16 characters when set, and is required when
  `METRICS_ENABLED=true` in production.
- `OTEL_SAMPLE_RATE` must be between 0 and 1.
- `PAYMENTS_MOCK=true` is rejected when `NODE_ENV=production`.
- `STRIPE_CAPTURE_METHOD` must be `automatic` or `manual`; currency lists are
  split on commas.
- Numeric defaults apply when a variable is absent; invalid values fail startup.
- Config errors print the offending key, for example:

  ```text
  Config validation error: "JWT_SECRET" is required
  ```

- To list every variable the code accepts, read the schema in
  `src/config/config.js`; this document mirrors it.
