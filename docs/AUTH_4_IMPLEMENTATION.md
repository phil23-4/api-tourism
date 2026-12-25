# AUTH-4 implementation notes

Date: 2026-12-24

This change implements `AUTH-4` (account-abuse controls, admin MFA, and
credential hardening) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Shared throttling and persistent backoff

New Mongo models:

- `RateLimitCounter` — fixed-window counters used by every express-rate-limit
  middleware (via `src/utils/mongoRateLimitStore.js`) and by the auth-abuse
  service. The store increments/resets atomically with a pipeline update.
- `AuthThrottle` — persistent consecutive-attempt state (`failures`,
  `blockedUntil`, TTL) per `scope` and hashed account/IP key.

`src/services/authAbuse.service.js` applies exponential backoff to password
login, MFA challenge creation/verification, forgot-password, and verification
resend. Both normalized account and IP keys are written; timeout responses are
`429 RATE_LIMITED` with `Retry-After` and `details.retryAfterSeconds`. Login
success/MFA success clear the relevant state; a new MFA challenge does **not**
reset failed-verification state (the challenge's max-attempt guard remains too).
Successful MFA enrollment and disable/re-enrollment clear the account state so
an administrator can recover. Password-reset and verification resend requests
are success-counted and use `account:email` + `ip` scoped state.

Credential-sensitive express limiters (`/v1/auth`, register, restore,
authenticated API, sensitive email sends) are keyed by account+IP and share the
Mongo store across processes. Express limiters still have the production-only
skip; the persistent `AuthThrottle` backoff is always on and testable locally.
`docs/API.md` documents the limits and retry contract.

## Durable outbound auth email

Auth verification/reset/account-existence/account-restore/email-change emails are
now enqueued as `Notification` outbox rows (`auth.verify_email`,
`auth.password_reset`, `auth.account_exists`, `auth.account_restore`,
`auth.email_change_verification`, `auth.email_change_notice`) using
`authEmail.service.js`. Template rendering is in
`notifications/defaultTemplates.js`. `send-notifications.js` remains the worker:
it claims, locks, retries and recovers the outbox, records per-item
checked/succeeded/failed/stale counts on the `notifications:send` heartbeat,
and exits non-zero when items fail. SMTP failure no longer loses an auth email
or blocks the auth request. Auth enqueue now triggers an immediate delivery
attempt for that row; the worker remains the retry path and the immediate path
uses the same atomic claim, so the message is still sent once.

## MFA keyring, production requirement and rotation

- `MFA_ENCRYPTION_KEY` is now required in production and must not equal
  `JWT_SECRET`; test/development may keep the domain-separated fallback.
- `MFA_ENCRYPTION_KEY_ID` (default `v1`) and
  `MFA_ENCRYPTION_PREVIOUS_KEYS` (JSON `{ id: key }`) form a versioned keyring.
- New TOTP ciphertext is `keyId.iv.tag.ciphertext`. Recovery-code HMACs are
  `keyId:digest`. Unversioned ciphertext/hashes and previous key ids remain
  readable during rotation; rotating JWT no longer affects MFA credentials.
- `yarn mfa:rotate-encryption` re-encrypts stored TOTP/pending secrets to the
  current key and reports recovery-code hashes still on old keys (one-way hashes
  remain verifiable while their key id stays in previous keys; users regenerate
  codes before removing the old key). Rotation steps are documented in
  [OPERATIONS.md](./OPERATIONS.md) and configuration in
  [CONFIGURATION.md](./CONFIGURATION.md).
- Production policy generation now unions `admin` into MFA-required roles by
  default even when an older stored policy omitted it. Administrators must enroll
  MFA before using protected routes in production.

## Password hashing and account timing

- `BCRYPT_COST` config (default `10`, minimum 10, maximum 15) controls hashing;
  `User` model and `softDelete` random passwords use it. Existing hashes keep
  their embedded cost and still verify.
- Passwords are validated and model-validated as at most **72 UTF-8 bytes**
  before hashing; login validation also rejects over-limit input, avoiding
  bcrypt truncation ambiguity. Unit tests cover ASCII 72/73 and multi-byte
  boundaries.
- Login compares the supplied password against a dummy bcrypt hash for unknown
  accounts, equalizing the expensive path and preventing account-existence
  timing leakage. Measured local result for cost 10: average 52ms, max 52ms
  across five hashes (`yarn password:benchmark`; Node 26.15, this host).

## Last-role-manager atomic guard

`roleManagerGuard.service.js` uses a Mongo-backed shared job lock
(`auth:last-role-manager`) as the one guard for user role changes, self
deactivation, soft deletion, and custom-role updates (which can remove manager
capability). Callers acquire it before re-reading state and count active
role-manager accounts; concurrent removals serialize so at most one can remove
the last manager. `userService.deactivateUser` and `userService.updateUserById`
both use the guard; `softDeleteService.deleteResource` wraps user deletion;
legacy tests for last-manager protection remain green.

## Tests

Added `tests/integration/authHardening.test.js` (12 tests) for the shared Mongo
store atomicity, account+IP throttling/retry headers, exponential delay,
success-counted forgot/resend, outbox worker delivery, MFA failure persistence
and re-enrollment recovery, bcrypt cost/72-byte boundary, dummy compare,
production admin MFA default, last-manager deactivation/soft-deletion guards,
and concurrent two-manager removal.

Also extended config, MFA utility, secret-box, and user-model tests for MFA key
rotation/legacy hashes, production key requirements, and password bytes.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| AUTH-4 affected suites | 15 suites / 238 tests passed |
| Full Jest suite | 100 suites / 726 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| `yarn password:benchmark` | cost 10, average 52ms / max 52ms |
| Prettier and `git diff --check` | Passed |
| OpenAPI/SDK | No new API route/schema; generated artifacts remain in sync |

Deployment: run `yarn migrate:indexes` once for the new rate-limit/auth-throttle
collections/indexes. No data backfill is required. Set an independent
`MFA_ENCRYPTION_KEY` in production before deploying; to rotate later, add the old
key to `MFA_ENCRYPTION_PREVIOUS_KEYS` with its id, run the rotation script, then
retire it after recovery codes are regenerated.
