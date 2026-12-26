# AWS EC2 + Docker Compose staging setup for VAL-1

This is the lowest-cost AWS staging path: one always-on EC2 host running the
published image with Docker Compose, a self-managed TLS reverse proxy, host
cron for the workers, and backups to S3. It targets the same VAL-1 staging gate
as the [ECS path](./AWS_STAGING_SETUP.md) and
[VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md), reusing the repository's
existing Compose overlays.

> **ADR 0001 deviation.** A single host has no managed load balancer and no
> multi-replica API, and a self-managed MongoDB has no managed PITR. Treat this
> as throwaway/staging only — not a production-topology rehearsal. If you need
> the ADR-0001 topology, use the [ECS Fargate path](./AWS_STAGING_SETUP.md).

## 0. Prerequisites and cost

- An AWS account, a VPC with a public subnet, a domain (or the Elastic IP), and
  a Route 53 (or external) DNS record for `staging-api.yourdomain.com`.
- **Cost:** a `t3.small`/`t3.medium` + 30 GB gp3 + an Elastic IP fits the free
  tier for the compute hours; the real cost is the MongoDB (Atlas is billed
  separately) and any data transfer. This is materially cheaper than Fargate +
  ALB, but credits still do not cover a managed MongoDB.

## 1. Host

1. Launch an Amazon Linux 2023 instance (`t3.small`+), 30 GB gp3, in a public
   subnet. Attach an **Elastic IP**.
2. Give it an IAM instance profile with `AmazonSSMManagedInstanceCore` so the
   workflow can deploy over **SSM Run Command** — no inbound SSH and no SSH key
   to distribute.
3. Security group: allow `80` and `443` from the internet; **do not** expose
   `3000` or `27017` (the app port stays bound to the host only, behind the
   proxy). No inbound `22` is required.
4. Install Docker Engine + the Compose v2 plugin, and create the app directory:

   ```bash
   sudo dnf install -y docker
   sudo systemctl enable --now docker
   sudo usermod -aG docker ec2-user
   sudo mkdir -p /opt/zim-tourism/secrets
   sudo chown -R ec2-user:ec2-user /opt/zim-tourism
   ```

5. Check out the repository (or a thin checkout holding just the Compose files)
   into `/opt/zim-tourism`. The deploy script runs
   `docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.image.yml`,
   so those three files must be present there. The smoke-only `mongodb` service
   in `docker-compose.smoke.yml` is never started in staging.

## 2. MongoDB

### Option A — Atlas on AWS (recommended)

Create an M10-class cluster with continuous backup/PITR (7-day PITR + 35-day
snapshots), a least-privilege app user, and allow the instance's Elastic IP on
the access list. See [AWS_STAGING_SETUP.md §1](./AWS_STAGING_SETUP.md) for the
user split. Use the TLS `mongodb+srv://` string for `MONGODB_URL`.

### Option B — self-managed `rs0` on the host (throwaway only)

Run a single-node replica set on a dedicated EBS volume and snapshot it
periodically. This has **no PITR** and is an explicit ADR-0001 deviation; keep it
off the public network (bind to `127.0.0.1`) and only for short-lived staging.

## 3. Secrets

Write the runtime values from [production.env.example](../deploy/production.env.example)
(replacing every `CHANGE_ME`) to a root-readable file outside the repo checkout,
e.g. `/opt/zim-tourism/secrets/api-tourism.env` (mode `600`). The production
overlay reads it through `PRODUCTION_RUNTIME_ENV_FILE`:

```bash
sudo install -m 600 -o ec2-user -g ec2-user /dev/null /opt/zim-tourism/secrets/api-tourism.env
# populate it, then export the path for the compose invocation
export PRODUCTION_RUNTIME_ENV_FILE=/opt/zim-tourism/secrets/api-tourism.env
```

The overlay already requires `MONGODB_URL`, `JWT_SECRET`, and
`MFA_ENCRYPTION_KEY`, and rejects `PAYMENTS_MOCK`/`NOTIFICATIONS_MOCK` under
`NODE_ENV=production`. Set `TRUST_PROXY=1` (the host proxy adds one hop) and the
same `METRICS_TOKEN` you put in the GitHub `staging` environment. Confirm the
client IP in a staging request log lands on the proxy, not `127.0.0.1`.

Registry access: the image is `ghcr.io/phil23-4/api-tourism`. If the package is
private, `docker login ghcr.io` once on the host with a `read:packages` token
(stored so the deploy's `docker compose pull` can run non-interactively).

## 4. TLS reverse proxy

Terminate TLS on the host and proxy to `127.0.0.1:3000`. With Caddy, `/etc/caddy/Caddyfile`:

```caddyfile
staging-api.yourdomain.com {
  reverse_proxy 127.0.0.1:3000
}
```

Caddy issues and renews the Let's Encrypt certificate automatically. The base
Compose file binds `3000:3000`; the host firewall/security group keeps it off
the internet. Mirror the app's body/timeout limits at the proxy — see
[reverse-proxy-limits.example.nginx.conf](../deploy/reverse-proxy-limits.example.nginx.conf).

## 5. Workers and backups (host cron)

Run the same released image for the workers and backup from the host:

```cron
# Worker runtime: 11 regular job heartbeats.
* * * * * cd /opt/zim-tourism && PRODUCTION_RUNTIME_ENV_FILE=/opt/zim-tourism/secrets/api-tourism.env docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.image.yml run --rm node-app node scripts/run-worker.js --all >> /var/log/zim-worker.log 2>&1

# Encrypted backup to S3 (OPS-4 archive).
30 2 * * * cd /opt/zim-tourism && PRODUCTION_RUNTIME_ENV_FILE=/opt/zim-tourism/secrets/api-tourism.env docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.image.yml run --rm node-app node scripts/backup-mongo.js >> /var/log/zim-backup.log 2>&1
```

Set `BACKUP_DESTINATION=s3://<bucket>/<prefix>`, `BACKUP_ENCRYPTION_KEY`,
`BACKUP_RETENTION_DAYS=35`, and the backup-status Mongo URLs in the env file.
The host's IAM instance profile needs write access to that bucket. Once both
have run, all **12** heartbeat series should be present (11 worker jobs plus
`backup:mongodb`).

## 6. GitHub `staging` environment

In **Settings → Environments → `staging`**, add:

| Secret | Purpose |
| --- | --- |
| `STAGING_BASE_URL` | API origin only, e.g. `https://staging-api.yourdomain.com` (no `/v1`) |
| `STAGING_ADMIN_TOKEN` | Short-lived token for a staging operator account (`jobs.read` + outbox read) |
| `STAGING_METRICS_TOKEN` | Same value as the app's `METRICS_TOKEN` |
| `STAGING_ALERTMANAGER_URL` | Staging Alertmanager API origin |
| `STAGING_ALERTMANAGER_TOKEN` | Alertmanager bearer token if required |
| `AWS_REGION` | Instance region |
| `EC2_INSTANCE_ID` | The staging host's instance id |
| `EC2_APP_DIR` | `/opt/zim-tourism` |
| `AWS_STAGING_DEPLOY_ROLE_ARN` | IAM role assumed by OIDC (preferred) |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Optional static fallback |

OIDC role policy: trust `token.actions.githubusercontent.com` with a condition
on `repo:phil23-4/api-tourism:environment:staging`, and allow only
`ssm:SendCommand`, `ssm:GetCommandInvocation`, and `ssm:ListCommandInvocations`
for the `AWS-RunShellScript` document (optionally scoped to `EC2_INSTANCE_ID`).

## 7. Deploy and roll back

Publish a release from `master` first, then dispatch
[deploy-staging-ec2.yml](../.github/workflows/deploy-staging-ec2.yml):

```bash
gh workflow run deploy-staging-ec2.yml \
  -f version=v1.0.0-rc.1 -f reason=VAL-1-staging
```

The workflow downloads the release manifest, assumes the staging role, then runs
[scripts/ec2-staging-deploy.js](../scripts/ec2-staging-deploy.js): it sends an
SSM Run Command that sets `IMAGE_REF` to the manifest's digest-pinned
`imageReference`, runs `docker compose pull` + `up -d --no-build`, and verifies
the running container image equals `IMAGE_REF`; the workflow then waits for
staging `/health` and `/ready` and uploads `ec2-staging-deploy.json`.

Roll back by dispatching with the previous version:

```bash
gh workflow run deploy-staging-ec2.yml \
  -f version=v1.0.0-rc.0 -f reason=rollback-from-v1.0.0-rc.1
```

The digest overlay pins the previous immutable image, so rollback never rebuilds
or pulls `latest`.

## 8. Finish the VAL-1 evidence

Identical to the ECS path — the probe/evidence tooling is platform-agnostic:

```bash
gh workflow run staging-validation.yml
node scripts/val1-staging-evidence.js --template > /tmp/val1-staging-evidence.json
# fill with observedAt + evidence for the 34 checks in deploy/val1-staging-matrix.example.json
node scripts/val1-staging-evidence.js --validate /tmp/val1-staging-evidence.json
```

Only after the validator exits 0 should VAL-1 be marked complete.

## One-time setup checklist

- [ ] EC2 host + Elastic IP + SSM instance profile; SG exposes only 80/443
- [ ] Docker Engine + Compose v2; `/opt/zim-tourism` checkout with the three Compose files
- [ ] MongoDB with continuous backup/PITR (or documented self-managed deviation), instance IP allow-listed
- [ ] `secrets/api-tourism.env` (mode 600) + `PRODUCTION_RUNTIME_ENV_FILE`; GHCR login if private
- [ ] Caddy/nginx TLS proxy → `127.0.0.1:3000`; body/timeout limits mirrored
- [ ] Host cron: worker every minute and backup daily to S3 (bucket write via instance profile)
- [ ] External staging collector/Sentry/Alertmanager with a real alert receiver
- [ ] GitHub `staging` environment secrets + OIDC deploy role
- [ ] Release candidate published and deployed by `deploy-staging-ec2.yml`
- [ ] `staging-validation.yml` green; 34-check VAL-1 evidence validator exit 0
