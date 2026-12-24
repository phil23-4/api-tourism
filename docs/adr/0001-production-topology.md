# ADR 0001: one production topology — managed MongoDB and digest-pinned containers

- Status: Accepted
- Date: 2026-12-25
- Work package: OPS-1

## Context

The repository contained several production-shaped paths: PM2 on a host, a
production Compose overlay that inherited the bundled single-node MongoDB, and
release tags that pointed at mutable `latest` images. The bundled MongoDB is
unauthenticated, single-node, and not backed up; it is suitable only for local
development and CI. Multiple documented paths also made the security and backup
boundary ambiguous.

## Decision

There is **one supported production topology**:

1. **API/runtime** — the immutable OCI image built from the root `Dockerfile`,
   running as the non-root `node` user. Production runs **2 or more stateless
   replicas** on a managed container platform behind a managed HTTPS load
   balancer. The image listens on `PORT`; the platform owns `TRUST_PROXY` and
   injects the runtime environment. Production does not use PM2, source mounts,
   a host-managed Node process, or the bundled Compose MongoDB.
2. **Database** — a **managed MongoDB replica set** (the reference provider is a
   MongoDB Atlas dedicated cluster): at least three voting data-bearing members,
   SCRAM/x.509 authentication, TLS required for client and intra-cluster
   connections, restricted network access, automated continuous backup with
   **point-in-time recovery (PITR)**, and a dedicated least-privilege database
   user for the API. The bundled `mongo` service in `docker-compose.dev.yml`,
   `docker-compose.test.yml`, and the CI-only `docker-compose.smoke.yml` is
   local/test-only and is excluded from the production composition.
3. **Workers** — scheduled jobs run from the **same released image digest** as
   separate platform tasks, with the same runtime secrets and database. OPS-2
   chooses the scheduler/lease mechanism; no second application image or host
   cron deployment is supported.
4. **Secrets** — credentials are sourced at task start from the platform's
   managed secret store and injected as environment variables. Where a platform
   exposes mounted secret files instead, `SECRETS_DIR` (or an explicit
   `NAME_FILE`) reads `/run/secrets/<lowercase_name>`; for example
   `/run/secrets/jwt_secret`. Production never reads a repository `.env` file.
   The reviewed production template is
   [`deploy/production.env.example`](../../deploy/production.env.example);
   placeholders are replaced only in the secret store, never committed.
5. **Release** — the `Container Security` workflow builds, scans, and publishes
   the candidate image by commit and uploads its image digest and CycloneDX
   SBOM. The `Release` workflow verifies successful `CI`, CodeQL, and `Container
   Security` checks for the exact commit, passes through a manually approved
   GitHub `production` environment, and promotes that **same scanned digest**
   to the immutable semver tag. The release attaches the SBOM and release
   manifest. Deployments reference the digest/tag produced by that workflow;
   they do not rebuild from a branch or pull `latest`.
6. **Backups/DR** — PITR and backup retention are configured in the managed
   database service. OPS-4 defines RPO/RTO and performs the restore rehearsal;
   the application only needs the connection string and index migration.

## Consequences

- `docker-compose.prod.yml` is a **production-mode smoke harness**, not a
  supported deployment mechanism. It requires an explicitly supplied
  `MONGODB_URL`, `JWT_SECRET`, and `MFA_ENCRYPTION_KEY`, contains no bundled
  database, and may read a secret-manager-mounted runtime file outside the
  repository. CI adds `docker-compose.smoke.yml` only for an ephemeral test DB.
- The bundled MongoDB images and Node base images are pinned by digest; the
  Compose services no longer set `container_name`, so platform scaling is not
  blocked by a global container name.
- Local development still uses `.env` and `docker-compose.dev.yml`. That is not
  a production path. `config.js` skips `.env` loading when `NODE_ENV=production`.
- JWT rotation invalidates tokens; MFA key rotation follows the versioned
  `MFA_ENCRYPTION_KEY_ID`/`MFA_ENCRYPTION_PREVIOUS_KEYS` procedure; database,
  payment, SMTP, and Cloudinary credentials are rotated in the secret store and
  rolled out as a new task revision. The release manifest records the image
  digest and SBOM so rollback selects a previously verified digest.
- A GitHub repository administrator must create the `production` environment
  and require at least one reviewer, and protect `master` so these checks are
  required. Those repository settings cannot be committed to the repository.
- OPS-2 may replace the current job scheduler; OPS-3 adds alert routing and
  OPS-4 completes backup/restore evidence. This ADR fixes the topology those
  work packages must target.
