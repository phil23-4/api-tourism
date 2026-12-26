# AWS staging (ECS Fargate) + MongoDB setup for VAL-1

This is the AWS twin of [Render staging setup](./RENDER_STAGING_SETUP.md). It
targets the same staging gate in [VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md)
— an image-backed web service on a managed container platform plus a managed
MongoDB replica set — and keeps the scanned immutable release digest, the real
Node runtime, the scheduler, and continuous backups. It uses AWS ECS Fargate
behind an Application Load Balancer, EventBridge Scheduler for the workers, and
(by default) MongoDB Atlas on AWS.

It satisfies the topology fixed by [ADR 0001](./adr/0001-production-topology.md):
immutable containers on a managed platform, a managed replica set with PITR, and
workers running from the same released digest.

## 0. Prerequisites and cost

- An AWS account with an IAM admin path for the one-time setup, a VPC with at
  least two subnets in different Availability Zones, a registered domain (or the
  ALB DNS name), and a hosted zone for TLS.
- **Cost reality:** AWS promotional/free credits cover AWS services only, and
  **not** MongoDB Atlas (billed separately). An always-on Fargate + ALB +
  NAT/Secrets/CloudWatch stack runs roughly `$60–120/month`, so credits cover
  roughly one month. The cheapest self-hosted variant in step 1 deviates from
  ADR 0001 — use it only for throwaway staging.
- Avoid Amazon DocumentDB as a MongoDB replacement: it has compatibility gaps
  with the transactions and aggregations this codebase relies on.

## 1. MongoDB (managed replica set with PITR)

### Option A — Atlas on AWS (recommended, ADR-0001 compliant)

1. Create a project `zim-tourism-staging` and a dedicated **M10-class** cluster
   in the AWS region matching your ECS region. M0 (free) has no continuous
   backup/PITR and does not meet the staging bar.
2. Enable **Cloud Backup** and **Continuous Cloud Backup**: a 7-day PITR window
   and 35-day snapshots.
3. Create database `zim_tourism_staging` and three least-privilege users:
   - `zim_staging_app`: read/write app user → `MONGODB_URL`;
   - `zim_staging_backup_reader`: read-only backup role → `BACKUP_MONGODB_URL`;
   - `zim_staging_heartbeat`: write-only on `jobheartbeats` (if the tier allows)
     → `BACKUP_STATUS_MONGODB_URL`.
   Use TLS connection strings (`mongodb+srv://...`). Never reuse production.
4. Network access: allow only the staging egress (a NAT Gateway Elastic IP, or
   the ECS tasks' NAT egress). Do not leave `0.0.0.0/0` open for a
   security-sensitive environment.

### Option B — self-managed replica set on EC2 (throwaway only)

One EC2 instance running a single-node `rs0` replica set on a dedicated EBS
volume, with EBS snapshots for backup. This is cheap but **does not** meet ADR
0001 (no managed HA, no PITR) — acceptable only for a short-lived staging that
is not a production-topology rehearsal.

## 2. Secrets in AWS Secrets Manager

Store each runtime value as a secret in Secrets Manager, not in the task
definition or the repository. The task definition injects them with
`secrets[].valueFrom`.

Values come from [production.env.example](../deploy/production.env.example),
replacing every `CHANGE_ME` and example domain with staging-only values. The
staging set required at minimum:

```text
NODE_ENV=production
CLIENT_URL=https://staging-app.yourdomain.com
PUBLIC_API_URL=https://staging-api.yourdomain.com/v1
CORS_ORIGINS=https://staging-app.yourdomain.com
TRUST_PROXY=1                     # verify against ALB X-Forwarded-For behaviour
MONGODB_URL=mongodb+srv://zim_staging_app:...@.../zim_tourism_staging?retryWrites=true&w=majority
JWT_SECRET=<openssl rand -hex 32>
MFA_ENCRYPTION_KEY=<openssl rand -hex 32>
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

Add staging-only provider values (Stripe `sk_test_...`/`whsec_...` with the test
webhook at `https://staging-api.yourdomain.com/v1/webhooks/stripe`; the Paynow
sandbox integration id/key and `PAYNOW_RESULT_URL`/`PAYNOW_RETURN_URL`; an SMTP
test mailbox; a Cloudinary staging account). Leave SMS/WhatsApp disabled unless
you have staging numbers and approved provider templates.

Do not set `PAYMENTS_MOCK=true` or `NOTIFICATIONS_MOCK=true` with
`NODE_ENV=production`; the config rejects them. Use real provider test-mode
credentials instead.

### Verify proxy trust

ECS sits behind an ALB. Start with `TRUST_PROXY=1`, then inspect a staging
request's logged client IP / `X-Forwarded-For` and the rate-limiter key. Adjust
to the exact hop count; a wrong value collapses clients into the ALB IP or
allows spoofing.

## 3. Network: VPC, ALB, TLS

1. Two public subnets for the ALB and two private subnets for the Fargate tasks
   (with a NAT Gateway for egress to Atlas, GHCR, SMTP, and providers).
2. ACM certificate for `staging-api.yourdomain.com`; attach it to an HTTPS
   listener (443) that redirects HTTP (80) to HTTPS.
3. ALB target group health check path `/health`, matching the API's readiness
   split (`/health` liveness, `/ready` includes the DB).
4. Security groups: ALB allows 443 from the internet; tasks allow the ALB SG on
   `PORT` only.

Mirror the app's HTTP limits at the ALB (idle timeout ≥ `HTTP_REQUEST_TIMEOUT_MS`)
and in the task's `HTTP_BODY_LIMIT`; see
[reverse-proxy-limits.example.nginx.conf](../deploy/reverse-proxy-limits.example.nginx.conf)
for the equivalent values.

## 4. ECS cluster, task definitions, service

1. Create a cluster `zim-tourism-staging` (Fargate).
2. Task execution role: pull from GHCR/ECR and read the Secrets Manager keys.
3. **API task definition** `zim-tourism-api-staging`: one container named `api`
   (the deploy script matches this name), the staging image digest, `PORT`,
   secrets injected via `valueFrom`, health check `/health`, logging to
   CloudWatch.
4. **Worker task definition** `zim-tourism-worker-staging`: same image digest,
   same secrets, command override `node scripts/run-worker.js --all`. Register
   it as a family and let EventBridge reference the family so new revisions are
   picked up.
5. **API service**: `zim-tourism-api-staging-service`, at least **2 tasks** in
   the private subnets behind the ALB target group. Auto-deploy is not a thing
   on ECS — deploys go through the workflow in step 8.

## 5. Scheduled jobs (EventBridge Scheduler)

Both schedules run the worker task definition family (latest revision) with a
container command override, so they always use the released digest.

1. **Worker runtime** — every minute (`rate(1 minute)`):
   `node scripts/run-worker.js`. This populates the 11 regular job heartbeats.
2. **Backup** — daily at 02:30 UTC (`cron(30 2 * * ? *)`):
   `node scripts/backup-mongo.js`, with `BACKUP_MONGODB_URL`,
   `BACKUP_STATUS_MONGODB_URL`, `BACKUP_ENCRYPTION_KEY`, `BACKUP_RETENTION_DAYS=35`,
   and `BACKUP_DESTINATION=s3://<bucket>/<prefix>`. Fargate local disks are
   ephemeral, so the encrypted archive + manifest must go to S3 (this is also
   the archive used for the OPS-4 restore rehearsal).

After both have run once, all **12** scheduler heartbeat series should be
present (11 worker jobs plus `backup:mongodb`). Force the first worker pass with
a one-off `node scripts/run-worker.js --all` and run `node scripts/backup-mongo.js`
once before probing.

## 6. GHCR pull credential

The release image lives at `ghcr.io/phil23-4/api-tourism@sha256:<digest>`.

1. Create a fine-grained GitHub token with `read:packages`.
2. Store it in Secrets Manager (e.g. `staging/ghcr`) as JSON
   `{"username":"<github-user>","password":"<token>"}`.
3. Reference it from each task definition's `repositoryCredentials`.

Alternatively push the scanned digest to ECR and use the ECR image URI.

## 7. GitHub `staging` environment

In GitHub: **Settings → Environments → `staging`**. Add:

| Secret | Purpose |
| --- | --- |
| `STAGING_BASE_URL` | API origin only, e.g. `https://staging-api.yourdomain.com` (no `/v1`) |
| `STAGING_ADMIN_TOKEN` | Short-lived access token for a staging operator account with `jobs.read` and outbox read |
| `STAGING_METRICS_TOKEN` | Same value as the app's `METRICS_TOKEN` |
| `STAGING_ALERTMANAGER_URL` | Staging Alertmanager API origin |
| `STAGING_ALERTMANAGER_TOKEN` | Alertmanager bearer token if required |
| `AWS_REGION` | ECS region |
| `ECS_CLUSTER` | `zim-tourism-staging` |
| `ECS_SERVICE` | `zim-tourism-api-staging-service` |
| `ECS_TASK_DEFINITION` | `zim-tourism-api-staging` (family) |
| `ECS_WORKER_TASK_DEFINITION` | `zim-tourism-worker-staging` (family) |
| `AWS_STAGING_DEPLOY_ROLE_ARN` | IAM role assumed by OIDC for deploys (preferred) |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Optional static fallback if OIDC is unavailable |

For OIDC, add a GitHub OIDC provider to IAM and a role trusting
`token.actions.githubusercontent.com` with a condition on
`repo:phil23-4/api-tourism:environment:staging`, granting only the ECS actions
the deploy needs (`ecs:DescribeTaskDefinition`, `ecs:RegisterTaskDefinition`,
`ecs:UpdateService`, `ecs:DescribeServices`, `iam:PassRole` for the task roles).
Configure reviewers for the `staging` environment as appropriate.

## 8. Deploy and roll back

Publish a release from `master` first (for example `v1.0.0-rc.1`) through the
Release workflow, then dispatch [deploy-staging-ecs.yml](../.github/workflows/deploy-staging-ecs.yml):

```bash
gh workflow run deploy-staging-ecs.yml \
  -f version=v1.0.0-rc.1 -f reason=VAL-1-staging
```

The workflow downloads the release manifest, assumes the staging role (OIDC, or
the static fallback), then runs
[scripts/ecs-staging-deploy.js](../scripts/ecs-staging-deploy.js): it registers
new task-definition revisions for the API and worker pinned to the manifest's
digest-pinned `imageReference`, points the service at the new API revision, polls
`DescribeServices` until the PRIMARY deployment is `COMPLETED` with
`runningCount == desiredCount`, then waits for staging `/health` and `/ready`. It
uploads `ecs-staging-deploy.json` as evidence.

Roll back by dispatching the same workflow with the previous published version:

```bash
gh workflow run deploy-staging-ecs.yml \
  -f version=v1.0.0-rc.0 -f reason=rollback-from-v1.0.0-rc.1
```

This pins the previous immutable digest, not a branch rebuild or `latest`.

## 9. Finish the VAL-1 evidence

The probe and evidence tooling is platform-agnostic and unchanged from the
Render path:

```bash
gh workflow run staging-validation.yml          # live probe against STAGING_BASE_URL
```

Then execute the 34 checks in
[val1-staging-matrix.example.json](../deploy/val1-staging-matrix.example.json)
using [VAL_1_IMPLEMENTATION.md](./VAL_1_IMPLEMENTATION.md), and fill/validate the
evidence record:

```bash
node scripts/val1-staging-evidence.js --template > /tmp/val1-staging-evidence.json
# fill with observedAt and evidence for all 34 checks
node scripts/val1-staging-evidence.js --validate /tmp/val1-staging-evidence.json
```

Only after the validator exits 0 should VAL-1 checks be marked complete.

## One-time setup checklist

- [ ] Atlas M10 staging project/cluster, separate users, continuous backup/PITR + 35-day snapshots (or documented EC2/rs0 deviation)
- [ ] NAT egress IPs → Atlas access list
- [ ] Secrets Manager entries for every runtime value; GHCR pull credential
- [ ] VPC + ALB + ACM cert; target group health check `/health`
- [ ] ECS cluster, API + worker task definitions (staging image digest), 2-task API service
- [ ] EventBridge Scheduler: worker (`rate(1 minute)`) and backup (`cron(30 2 * * ? *)`) to S3
- [ ] External staging collector/Sentry/Alertmanager and a real alert receiver
- [ ] GitHub `staging` environment secrets + OIDC deploy role
- [ ] Release candidate published and staging deployed by `deploy-staging-ecs.yml`
- [ ] `staging-validation.yml` green; 34-check VAL-1 evidence validator exit 0
