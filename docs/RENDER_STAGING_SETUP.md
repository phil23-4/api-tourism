# Render staging + Atlas M10 setup for VAL-1

This is the concrete path for the staging gate in
[VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md): **Render image-backed web
service + MongoDB Atlas M10-class replica set**. It keeps the scanned immutable
release digest, the real Node runtime, the scheduler, and Atlas backups, while
using staging-only domains and test-mode providers.

## 1. Create the Atlas M10 staging cluster

1. In Atlas, create a separate project (for example `zim-tourism-staging`) and
   a dedicated M10-class cluster. Choose the Atlas provider/region closest to
   the Render region (for example Render Oregon with Atlas AWS `us-west-2`).
2. Enable **Cloud Backup** and **Continuous Cloud Backup**. Configure the
   staging retention/PITR window to match the OPS-4 policy as closely as the
   tier allows: a 7-day PITR window and 35-day snapshots. On M10-class clusters,
   cloud backup is a dedicated-cluster feature; verify the Backup tab shows
   continuous backup enabled before continuing.
3. Create the staging database (for example `zim_tourism_staging`) and these
   separate users:
   - `zim_staging_app`: read/write app user → `MONGODB_URL`;
   - `zim_staging_backup_reader`: read-only backup role → `BACKUP_MONGODB_URL`;
   - `zim_staging_heartbeat`: write-only on `jobheartbeats` if possible →
     `BACKUP_STATUS_MONGODB_URL`.
   Use TLS in the connection string (`mongodb+srv://...`). Never reuse the
   production cluster, users, or secrets.
4. Network access: allow only Render's outbound IPs. Render shared outbound IPs
   are not suitable for a tight allowlist; use **Render Dedicated IPs** (a Pro
   workspace add-on; each set has three fixed IPv4 addresses) and add those
   three addresses to the Atlas access list. Do not leave `0.0.0.0/0` open for a
   security-sensitive staging environment if you can avoid it. See
   [Render Dedicated IPs](https://render.com/docs/dedicated-ips) and
   [Atlas IP access list](https://www.mongodb.com/docs/atlas/security/ip-access-list/).
5. Save the connection strings and staging-only credentials in the secret store
   you will use for Render environment variables.

## 2. Register a Render registry credential for GHCR

The release workflow pushes the scanned image to
`ghcr.io/phil23-4/api-tourism` under a digest.

1. Create a fine-grained GitHub token with `read:packages` for the GHCR package.
2. In Render: **Registry Credentials → Add credential**, choose GitHub Container
   Registry, and store the token under a name such as `ghcr-staging`.
3. Attach that credential to the Render web service and staging cron services.
   Render supports GitHub Container Registry for private images; see
   [Render: Deploy a prebuilt Docker image](https://render.com/docs/deploying-an-image).

## 3. Create the Render web service

In Render: **New → Web Service → Existing Image**:

- name: `zim-tourism-api-staging`
- image URL: the release manifest's `imageReference`, for example
  `ghcr.io/phil23-4/api-tourism@sha256:<digest>` (the first deploy can use any
  published immutable release digest)
- region: same region as the Atlas cluster
- instance count: two when the plan supports it, otherwise at least one paid
  always-on instance (free services spin down and cannot validate heartbeats)
- health check path: `/health`
- auto-deploy: off (image-backed services do not auto-deploy on GHCR push)
- registry credential: the credential from step 2

Set these Render environment variables from
[production.env.example](../deploy/production.env.example), replacing all
example domains and credentials:

```text
NODE_ENV=production
PORT=3000                         # Render injects PORT; keep this consistent if set
CLIENT_URL=https://staging-app.yourdomain.com
PUBLIC_API_URL=https://staging-api.yourdomain.com/v1
CORS_ORIGINS=https://staging-app.yourdomain.com
TRUST_PROXY=1                     # verify against Render's forwarded headers
MONGODB_URL=mongodb+srv://zim_staging_app:...@.../zim_tourism_staging?retryWrites=true&w=majority
JWT_SECRET=<random-32-byte-hex>
MFA_ENCRYPTION_KEY=<random-key>
MFA_ENCRYPTION_KEY_ID=v1
BCRYPT_COST=10
PAYMENTS_MOCK=false
NOTIFICATIONS_MOCK=false

METRICS_ENABLED=true
METRICS_TOKEN=<random-16+-chars>
OTEL_ENABLED=true
OTEL_EXPORTER_OTLP_ENDPOINT=https://<staging-collector>
OTEL_SERVICE_NAME=zim-tourism-api-staging
OTEL_SAMPLE_RATE=0.1
SENTRY_ENVIRONMENT=staging
SENTRY_DSN=https://<staging-sentry-dsn>
RELEASE=<published-release-tag>
```

Add staging-only provider values:

- Stripe: `STRIPE_SECRET_KEY=sk_test_...` and
  `STRIPE_WEBHOOK_SECRET=whsec_...`, with the Stripe test webhook pointing to
  `https://staging-api.yourdomain.com/v1/webhooks/stripe`.
- Paynow test/sandbox merchant: `PAYNOW_INTEGRATION_ID`,
  `PAYNOW_INTEGRATION_KEY`,
  `PAYNOW_RESULT_URL=https://staging-api.yourdomain.com/v1/webhooks/paynow`, and
  `PAYNOW_RETURN_URL=https://staging-app.yourdomain.com/bookings` (and the
  provider sandbox base URL if the integration requires one).
- SMTP test mailbox: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`,
  `SMTP_PASSWORD`, `EMAIL_FROM`.
- Cloudinary staging account: `CLOUD_NAME`, `CLOUD_API_KEY`,
  `CLOUD_API_SECRET`.
- Leave SMS/WhatsApp disabled unless explicit staging numbers and approved
  provider templates exist.

Do not set `PAYMENTS_MOCK=true` or `NOTIFICATIONS_MOCK=true` with
`NODE_ENV=production`; the config rejects them. Use real provider test-mode
credentials instead.

### Verify proxy trust

Render terminates TLS at its proxy. Start with `TRUST_PROXY=1`, then inspect a
staging request's logged client IP / `X-Forwarded-For` behaviour and the rate
limiter key. If Render adds another proxy hop for your plan, adjust
`TRUST_PROXY` to the exact hop count. Wrong values can collapse all clients
into the proxy IP or allow `X-Forwarded-For` spoofing.

## 4. Create the Render cron jobs

Both cron jobs use the same staging image digest and the same secret-store
values as the web service.

1. **Worker runtime** — run every minute (`* * * * *`):
   ```bash
   node scripts/run-worker.js
   ```
   This populates the 11 regular job heartbeats (notifications, booking holds,
   reconcile/purge, financial integrity, operations, exports, announcements,
   webhook reclaim). Keep the same `NODE_ENV=production` and `MONGODB_URL`.
2. **Backup runner** — daily at 02:30 UTC (`30 2 * * *`):
   ```bash
   node scripts/backup-mongo.js
   ```
   Provide `BACKUP_MONGODB_URL`, `BACKUP_STATUS_MONGODB_URL`,
   `BACKUP_ENCRYPTION_KEY`, `BACKUP_OUTPUT_DIR`, `BACKUP_RETENTION_DAYS=35`, and
   `BACKUP_DESTINATION`. Render cron containers have ephemeral local disks, so
   do not treat `BACKUP_OUTPUT_DIR` as the only copy: attach a persistent disk
   or run the archive step on an operator runner and copy the encrypted archive
   + manifest to a separate backup account/object store. This is also the
   staging archive used for the OPS-4 restore rehearsal.

After both have run once, all **12** scheduler heartbeat series should be
present (11 worker jobs plus `backup:mongodb`). You can force the first worker
pass with a one-off `node scripts/run-worker.js --all` and run
`node scripts/backup-mongo.js` once before probing.

## 5. Create the GitHub `staging` environment secrets

In GitHub: **Settings → Environments → New environment → `staging`**. Add:

| Secret | Purpose |
| --- | --- |
| `STAGING_BASE_URL` | API origin only, e.g. `https://staging-api.yourdomain.com` (no `/v1`) |
| `STAGING_ADMIN_TOKEN` | Short-lived access token for a dedicated staging operator account with `jobs.read` and notification-outbox read |
| `STAGING_METRICS_TOKEN` | Same value as the app's `METRICS_TOKEN` |
| `STAGING_ALERTMANAGER_URL` | Staging Alertmanager API origin |
| `STAGING_ALERTMANAGER_TOKEN` | Alertmanager bearer token if required |
| `RENDER_STAGING_API_KEY` | Render workspace API key scoped to staging service read + deploy run |
| `RENDER_STAGING_SERVICE_ID` | Render service ID such as `srv-...` |

Configure required reviewers for the `staging` environment as appropriate. The
live probe is dispatched by
[staging-validation.yml](../.github/workflows/staging-validation.yml) using
these probe secrets.

## 6. Deploy a published immutable release to staging

Publish a release from `master` first, for example `v1.0.0-rc.1`, through the
existing Release workflow. Then dispatch
[deploy-staging-render.yml](../.github/workflows/deploy-staging-render.yml):

```bash
gh workflow run deploy-staging-render.yml \
  -f version=v1.0.0-rc.1 -f reason=VAL-1-staging
```

The workflow downloads the GitHub release manifest, calls the Render API
`POST /v1/services/{serviceId}/deploys` with the manifest's digest-pinned
`imageReference`, polls the deploy until Render reports `live`, verifies the
deploy image ref/SHA matches the released digest, and waits for the staging
`/health` and `/ready` to return 200. It uploads `render-staging-deploy.json` as
evidence.

The Render API request shape is documented at
[Render: Trigger a deploy](https://api-docs.render.com/reference/create-deploy)
and [Retrieve a deploy](https://api-docs.render.com/reference/retrieve-deploy).
The deploy hook alternative is documented at
[Render Deploy Hooks](https://render.com/docs/deploy-hooks); this workflow uses
the REST API so it can poll `status=live` and compare the resolved image digest.

To roll back staging, dispatch the same workflow with the previous published
version recorded in the release manifest's `rollback.previousVersion`:

```bash
gh workflow run deploy-staging-render.yml \
  -f version=v1.0.0-rc.0 -f reason=rollback-from-v1.0.0-rc.1
```

It sends the previous immutable digest, not a branch rebuild or tag.

## 7. Finish the VAL-1 evidence

1. Run `gh workflow run staging-validation.yml` and confirm probe checks pass
   with real metrics, admin jobs, HTTPS redirect, and Alertmanager.
2. Execute the 34 checks in [val1-staging-matrix.example.json](../deploy/val1-staging-matrix.example.json)
   using the procedures in [VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md).
3. Fill/validate the evidence record:
   ```bash
   node scripts/val1-staging-evidence.js --template > /tmp/val1-staging-evidence.json
   # fill with observedAt and evidence for all 34 checks
   node scripts/val1-staging-evidence.js --validate /tmp/val1-staging-evidence.json
   ```
4. Only after the validator exits 0 should VAL-1 checks be marked complete and
   the evidence snapshot attached to the release/go-no-go record.

## One-time setup checklist

- [ ] Atlas staging M10 project/cluster, separate users, continuous backup/PITR + 35-day snapshots
- [ ] Render dedicated outbound IPs → Atlas access list
- [ ] Render GHCR registry credential with `read:packages`
- [ ] Render web service from immutable image digest; staging env/provider secrets; health `/health`
- [ ] Render worker cron (every minute) and backup cron (daily), same digest
- [ ] Render external staging collector/Sentry/Alertmanager and real alert receiver
- [ ] GitHub `staging` environment secrets above
- [ ] Release candidate published and staging deployed by `deploy-staging-render.yml`
- [ ] `staging-validation.yml` green; 34-check VAL-1 evidence validator exit 0
