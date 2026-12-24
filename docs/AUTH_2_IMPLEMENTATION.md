# AUTH-2 implementation notes

Date: 2026-12-24

This change implements `AUTH-2` (atomic session rotation and revocation) from
the [production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Root cause and fix

Refresh previously did a non-atomic token lookup and then upserted the session
by id. A refresh racing logout or admin session delete could recreate the row,
and two concurrent refreshes could both write a token; the losing request then
fell through to reuse detection and revoked every session for the user.

### Session creation only at login/MFA completion

`generateAuthTokens` now always creates a brand-new `Token` session row with a
new `_id` and never upserts. It is called only from direct login and completed
MFA. Refresh uses the separate `rotateAuthTokens` path.

### Atomic rotation

Refresh verifies the signed JWT payload, checks the user/password epoch/idle
policy, then claims the existing row with one `findOneAndUpdate` whose filter is
all of:

- session `_id` (from the JWT `sid`, when present) and presented `token`
- `user`, `type: refresh`, `blacklisted: false`
- `expires: { $gt: now }`

The update replaces the current token and expiry while keeping the same session
row and `sid`. There is no upsert, so logout or an admin revoke that deletes the
row makes a racing claim return `null`; no session can be recreated. Tokens are
only returned when the claim wins. Legacy refresh tokens without a `sid` still
claim their existing row by token/user/type/expiry and the new pair carries the
row's `sid`.

### Distinguishing simultaneous refresh from reuse

`Token` now has a bounded `rotatedTokens` array of
`{ tokenHash, rotatedAt }` subdocuments (SHA-256 hashes, last 10 entries), with
an index on `rotatedTokens.tokenHash`. A successful claim appends the replaced
token's hash. If a refresh fails because the current row is missing, the history
is checked first:

- if the hash was rotated within `JWT_REFRESH_ROTATION_GRACE_SECONDS`
  (default `10`, configurable 0–300), this was a simultaneous refresh losing
  the atomic claim: return `401` without revocation;
- after the grace window, the old token is genuine reuse: delete only that
  session family and record `auth.refresh_token_reuse_detected` with the
  revoked-family count.

Other sessions for the same user are untouched by reuse detection. Access
tokens already carry `sid` and are checked against the live session row in the
JWT strategy, so deleting the family immediately invalidates its access tokens
as well.

## Configuration and deployment

- `JWT_REFRESH_ROTATION_GRACE_SECONDS` defaults to `10`; documented in
  [CONFIGURATION.md](./CONFIGURATION.md) and `.env.example`.
- `tokens.rotatedTokens` is additive; no data backfill is required.
- Run `NODE_ENV=production yarn migrate:indexes` once to build the new
  `tokens.rotatedTokens.tokenHash` index (the same migration command already
  required for schema releases).

## Regression tests

Added to `tests/integration/sessions.test.js`:

- two concurrent refreshes: exactly one wins; the other returns 401 without
  reuse revocation, and an unrelated active session remains valid;
- refresh paused at its claim racing **logout**: the deleted session is not
  recreated;
- refresh paused at its claim racing **admin session revoke**: the deleted
  session is not recreated;
- genuinely reused token after aging the bounded history revokes only the
  affected session family while an unrelated session remains usable.

The existing rotation/reuse test now explicitly ages the rotation history before
replaying the old token; the immediate-repeat test remains in `auth.test.js` and
asserts the same-token loser receives `401`.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 98 suites / 692 tests passed |
| AUTH-2 session suites | 3 suites / 83 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier and `git diff --check` | Passed |
| OpenAPI/SDK | No route/schema change; generated artifacts remain in sync |

The new concurrency/race tests are expected to fail on the pre-fix baseline
because the old flow only did a lookup followed by an upsert, and reuse revoked
all user sessions.
