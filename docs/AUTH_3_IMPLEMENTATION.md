# AUTH-3 implementation notes

Date: 2026-12-24

This change implements `AUTH-3` (verified email-change flow) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Email-change state and endpoints

`User` now stores the proposed address separately from the canonical login email:

- `pendingEmail`
- `pendingEmailRequestedAt`
- `pendingEmailExpiresAt`

The canonical `email` and `isEmailVerified` remain unchanged until confirmation.
The email-change token uses the existing email-verification lifetime, is bound to
the user and proposed address (plus the initiating `sid` for self-service), and
is a single-use `emailChange` token type.

New endpoints:

| Method | Path | Access | Behavior |
| --- | --- | --- | --- |
| `POST` | `/v1/auth/email-change` | Auth | Re-authenticates with current password plus current MFA factor when enabled; validates the new address; stores pending fields; deletes earlier email-change tokens; sends a confirmation link to the new address and a tokenless notice to the old address; returns `202` |
| `GET` | `/v1/auth/email-change` | Auth | Returns pending address/requested/expiry fields |
| `POST` | `/v1/auth/email-change/confirm` | Public token | Atomically consumes the token, promotes `pendingEmail` to `email`, sets `isEmailVerified = true`, clears pending fields, expires old verification/reset/email-change tokens, and revokes other refresh sessions |
| `DELETE` | `/v1/auth/email-change` | Auth | Cancels the pending change and invalidates its token |
| `POST` | `/v1/users/:userId/email-change` | Admin `manageUsers` | Admin request path requiring the admin's own current password/MFA; sends the same emails, uses the same pending state and mailbox confirmation, and audits `adminInitiated: true` |

The confirmation transaction keeps the initiating session (`sid` in the token)
when present. A stolen access token cannot change the canonical email without
the current password (and MFA) to request the change and control of the new
mailbox to consume the link.

## Legacy and admin paths

`PATCH /v1/users/:userId` no longer writes an email. A same-address case/space
no-op is accepted; any different address returns
`400 EMAIL_CHANGE_REQUIRES_VERIFICATION` for both self and admin callers. Admin
email changes go through the explicitly audited `POST
/v1/users/:userId/email-change` request route and are still mailbox-verified.
There is no direct admin write bypass.

## Login and password-reset rules

The existing **unverified accounts may log in** rule is retained and now tested
explicitly: unverified users need to reach account/verification endpoints.
`POST /v1/auth/forgot-password` sends a verification link, not a reset link, for
an unverified account. `generateResetPasswordToken` returns no token for an
unverified account. Admin password-reset requests for an unverified target send
verification and return `202` with `Verification email sent`; no reset token is
generated. Password changes/resets also clear a pending email change and its
tokens.

New audit actions: `auth.email_change_requested`,
`auth.email_change_completed`, `auth.email_change_cancelled`.

## Regression tests

Added `tests/integration/emailChange.test.js` (10 tests) covering:

- unchanged canonical email/verification while pending, plus status and both
  new-address confirmation mail and old-address tokenless notice;
- re-authentication: wrong password, MFA enabled/missing/invalid/valid recovery
  factor;
- unchanged/taken address rejection;
- atomic confirmation, old verify/reset token expiry, session revocation, old
  login rejection, new login, link replay rejection, and audit metadata;
- cancellation and link invalidation;
- replacement request invalidating the previous link;
- expired pending window rejection;
- administrator request requiring re-authentication, audit, and same mailbox
  verification;
- legacy PATCH never writing an email directly;
- password change clearing pending email state.

Also added two email-template unit tests, an explicit unverified-login test, a
forgot-password unverified-email test, and an admin-reset unverified test.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| AUTH-3 affected suites | 5 suites / 148 tests passed |
| Full Jest suite | 99 suites / 707 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier and `git diff --check` | Passed |
| OpenAPI/SDK regeneration | In sync |
| `yarn openapi:generate` / `yarn sdk:generate` | Passed |

The changed suites pass on the final implementation. No Role/User data migration
is required: the pending fields are additive and default to null.
