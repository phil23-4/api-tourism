# OPS-1 implementation notes

Date: 2026-12-25

This change implements `OPS-1` (production topology, secrets, and release
artifacts) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## One production topology (ADR 0001)

[ADR 0001](./adr/0001-production-topology.md) records the only supported
production topology:

- digest-pinned, stateless non-root containers from the root `Dockerfile`,
  running at least two replicas on a managed container platform behind HTTPS;
- a managed MongoDB replica set with authentication, TLS, HA (at least three
  voting members), restricted network access, and continuous backup/PITR;
- scheduled tasks from the same released image digest;
- credentials injected at runtime from the managed secret store; and
- release tags that reference the scanned image digest, never a branch rebuild
  or mutable `latest`.

PM2 and plain Node remain legacy local diagnostics. The bundled MongoDB is
allowed only in the dev/test Compose overlays and the CI-only smoke overlay.

## Compose, image pins, and scaling

- `docker-compose.yml` is now app-only and has no environment file,
  `depends_on: mongodb`, or bundled database.
- `docker-compose.dev.yml` and `docker-compose.test.yml` own the local/CI
  single-node MongoDB 7 replica set and set their own environment.
- `docker-compose.prod.yml` requires explicit `MONGODB_URL`, `JWT_SECRET`, and
  `MFA_ENCRYPTION_KEY` values. It has no bundled MongoDB, no `.env` file, and no
  `container_name`. It may optionally read a secret-manager-mounted runtime file
  outside the repository via `PRODUCTION_RUNTIME_ENV_FILE`. It is a smoke
  harness, not a supported deployment mechanism.
- `docker-compose.smoke.yml` is CI-only: it adds an ephemeral bundled MongoDB so
  the production-mode smoke can still run without exposing that database through
  the production file.
- All Compose `container_name` fields were removed so the platform can scale
  replicas.
- The Node base/runtime (`node:26-alpine@sha256:5f34ae84…`) and MongoDB images
  (`mongo:7@sha256:2e7d41a1…`) are digest-pinned in the Dockerfile, Compose
  files, and the CI MongoDB startup.
- `yarn docker:prod` was replaced by the clearly non-deployment `yarn docker:smoke`
  command. README/OPERATIONS/ARCHITECTURE point only to the release path for
  production.

The production Compose check was verified to fail with:
`required variable MONGODB_URL is missing a value`. With the runtime values
provided, `docker compose ... config --services` lists only `node-app`.

## Runtime secrets and reviewed template

`src/config/config.js` now skips `dotenv` entirely when
`NODE_ENV=production`. This prevents a repository `.env` from supplying
production credentials. `src/config/runtimeSecrets.js` can hydrate credentials
from the platform secret store when exposed as mounted files:

- `SECRETS_DIR` defaults to `/run/secrets` in production and files are named
  after the lower-cased environment variable, for example
  `/run/secrets/jwt_secret` or `/run/secrets/mongodb_url`;
- an explicit `<NAME>_FILE` path takes precedence, and a missing/empty explicit
  file or an explicit file read error fails startup;
- existing environment variables win over files.

The credential allowlist covers MongoDB URLs, JWT, MFA keys and previous keys,
SMTP password, Cloudinary, Stripe, Paynow, Twilio, WhatsApp, metrics, and
Sentry. The optional `SECRETS_DIR` setting is handled before Joi validation.

`deploy/production.env.example` is the reviewed, tracked production template. It
includes the current AUTH-4 and DATA-2 settings, leaves optional providers off
by default, and deliberately uses `CHANGE_ME` for required secrets so an
unreplaced template fails validation. `tests/unit/config/productionTemplate.test.js`
parses it and validates it after synthetic secret/URL replacement. The template
covers `MFA_ENCRYPTION_KEY`, `MFA_ENCRYPTION_KEY_ID`, `BCRYPT_COST`,
`EXPORT_LEASE_SECONDS`, `UNSUBSCRIBE_TOKEN_MINUTES`, optional
`JWT_ISSUER`/`JWT_AUDIENCE`, and the managed `MONGODB_URL`.

`tests/unit/config/runtimeSecrets.test.js` and
`tests/unit/config/rotationRehearsal.test.js` verify mixed environment/file
loading, precedence, explicit-file failure, production's refusal to read
`DOTENV_CONFIG_PATH`, and a complete secret-store revision replacing JWT, MFA,
Stripe/Paynow, SMTP, Cloudinary, and database credentials.

## Credential rotation runbook and rehearsal

[OPERATIONS.md](./OPERATIONS.md#credential-rotation-runbook) has a table and
procedure for all six credential classes: JWT, MFA (versioned
`MFA_ENCRYPTION_KEY_ID`/`MFA_ENCRYPTION_PREVIOUS_KEYS`), payments, SMTP,
Cloudinary, and MongoDB. Every rotation uses a new managed-secret-store version
and a new task revision from the **same released image digest**, followed by a
specific verification check before revoking the prior version.

`tests/unit/config/rotationRehearsal.test.js` performs the local
configuration-level rehearsal: it writes one complete secret-store revision,
then replaces all six classes and starts a fresh production process to confirm
each new value (including MFA previous keys) is picked up. The runbook records
the additional staging rehearsal and rollback evidence required before launch;
no real production credential was rotated during this change.

## Scanned digest and SBOM release workflow

`Container Security` now, only on successful `master` pushes and after the
critical scan, pushes the scanned image to GHCR by `sha-<commit>` and uploads
`image-digest` artifacts (`image-digest.txt` plus its repository reference).
SBOM upload remains per-run. Pull requests still build/scan but never publish.

The new manual `.github/workflows/release.yml`:

1. requires dispatch from `master` and a semver-like `vX.Y.Z` input;
2. verifies successful `test`, `build-scan`, CodeQL (`CodeQL`,
   `Analyze (actions)`, `Analyze (javascript-typescript)`) checks for the exact
   commit and finds successful push runs for CI and Container Security;
3. downloads the SBOM and digest artifacts from that exact security run,
   validates the digest/repository pairing, and writes a release manifest
   (commit, digest, SBOM SHA-256, and check run URLs);
4. a `promote` job assigned to the GitHub `production` environment (configure
   required reviewers) refuses to overwrite an existing version tag and uses
   `docker buildx imagetools create` to tag the scanned digest, verifying that
   the tag still references it; and
5. creates a GitHub release at the commit with the CycloneDX SBOM and manifest
   attached.

Repository administrators must configure the `production` environment reviewer
and required checks/branch protection in GitHub; those settings cannot be
committed as source. Real payment/provider accounts, database credentials, and
the staging rotation/restore evidence remain operator tasks (OPS-4 and staging
validation).

OPS-5 supersedes the operator-only branch setup: the reviewed ruleset is now
tracked in `deploy/github-ruleset-main.example.json` and applied, release
evidence verifies CodeQL via code-scanning analyses and re-scans the candidate
digest for newly disclosed critical CVEs, and deploy/rollback is automated. See
[OPS_5_IMPLEMENTATION.md](./OPS_5_IMPLEMENTATION.md).

## Verification

Run on 2026-12-25 with Node.js 26 and an isolated local MongoDB replica set:

| Check | Result |
| --- | --- |
| `yarn lint` | Passed |
| Full Jest suite | 110 suites / 765 tests passed |
| `yarn audit:prod` | No production critical/high advisories |
| Compose dev/test/prod configuration | Passed; production fails without `MONGODB_URL` and has no `mongodb` service |
| Workflow YAML parsing and embedded `bash -n` | Passed |
| Prettier and `git diff --check` | Passed |

## Operator setup after merge

1. Create the GitHub `production` environment with at least one required
   reviewer and protect `master` so `CI`, CodeQL, and `Container Security` are
   required. Ensure package write permission is allowed for the security and
   release workflows.
2. Configure the managed MongoDB replica set with authentication, TLS, HA, and
   PITR; place the connection URI and the reviewed template values in the
   managed secret store. Do not create a host `.env`.
3. Merge to `master`, wait for the checks and published candidate digest/SBOM,
   then dispatch `Release` with the desired version. Approve the promotion once
   the review gate is satisfied.
4. Deploy the released digest/tag on the managed container platform and run
   migrations as a one-off task from the same digest.
