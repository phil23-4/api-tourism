# AUTH-1 implementation notes

Date: 2026-12-24

This change implements `AUTH-1` (remove custom-role escalation) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Root cause and fix

Role grant/manage checks compared only keys in the granular permission
catalogue. Built-in roles also carry legacy route rights, so a custom role with
only `roles.manage` could assign a role such as `guide` or `leadGuide` whose
legacy rights (for example `manageTours`, `manageGuides`, or `manageUser`) it did
not hold. A custom role holding every granular permission could likewise assign
the built-in `admin` role while lacking its legacy rights.

`role.service.js` now treats the resolver result as the one effective-rights set
for authorization, grant checking, and manage checking:

- `getGrantedPermissions` / `getUserPermissions` resolve the union of built-in
  defaults plus stored role permissions, then filter to known granular
  permissions and legacy route rights for comparisons.
- `assertActorCanGrant` and `assertActorCanManage` compare **all** effective
  rights, not only `PERMISSION_SET`. Missing legacy and granular rights both
  produce `ROLE_PERMISSION_ESCALATION`.
- `updateUserRole` checks both the target role it would grant and the role whose
  rights it would remove. Custom-role create/update and deletion use the same
  effective resolver; a manager cannot grant or manage a role (or remove a role)
  whose effective rights exceed their own.
- `createUser` accepts the acting user and applies the same grant check when a
  caller supplies a role, closing the role-assignment path through user
  creation.
- The built-in `admin` role now carries every legacy route right as well as
  every granular permission. Without this, strict subset checking would stop an
  administrator from assigning built-in roles that include self-service rights
  such as `createReview` or the reserved `manageGuides` right. The admin role is
  now a true effective-rights superset, while custom roles remain limited to
  the granular catalogue.
- `user.role_changed` audit events now record `effectiveBefore` and
  `effectiveAfter` snapshots (both `permissions` and legacy `rights`) alongside
  `fromRole`, `toRole`, and `sessionsRevoked`.

The role-change audit is written only after the mutation succeeds. The change
does not add fields to the Role model, so no data migration is required; the
existing startup `ensureBuiltInRoles` sync seeds the expanded admin defaults on
the next boot.

## Regression tests

Added to `tests/integration/customRoles.test.js`:

- a `roles.manage`-only manager cannot assign `guide`, `leadGuide`, or `admin`;
- an all-granular manager cannot assign `admin` or remove a guide's legacy rights
  while it still can assign a role whose effective rights are a subset;
- a role manager cannot upgrade a custom role beyond their rights;
- a legacy `manageUsers`-only manager cannot create a more privileged user.

Updated `tests/integration/admin.test.js` asserts the `user.role_changed` audit
event includes effective before/after snapshots and `tests/integration/permissions.test.js`
asserts the built-in admin role contains every granular permission and legacy
right.

## Verification

Run on 2026-12-24 with Node.js 26.15 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| AUTH-1 affected suites | 7 suites / 116 tests passed |
| Full Jest suite | 98 suites / 688 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier and `git diff --check` | Passed |
| OpenAPI/SDK | No route/schema change; generated artifacts remain in sync |

The AUTH-1 escalation tests are expected to fail on the pre-fix baseline because
they exercise legacy-right grants that the old granular-only filter allowed.
