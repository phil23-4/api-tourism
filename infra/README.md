# AWS staging infrastructure (CDK)

Infrastructure-as-code for the AWS staging environment fixed by
[ADR 0001](../docs/adr/0001-production-topology.md): immutable release images on
ECS Fargate behind an Application Load Balancer, EventBridge-scheduled workers
and backups, and encrypted backups in S3. It is the automated twin of the manual
checklist in [AWS_STAGING_SETUP.md](../docs/AWS_STAGING_SETUP.md) and produces the
exact resource names the CI deploy workflow
([deploy-staging-ecs.yml](../.github/workflows/deploy-staging-ecs.yml)) and
[scripts/ecs-staging-deploy.js](../scripts/ecs-staging-deploy.js) expect.

## What it creates

| Resource | Name | Purpose |
| --- | --- | --- |
| VPC | 2 AZ, public + private subnets, 1 NAT | ALB in public, tasks in private |
| ALB + target group | `zim-tourism-staging-alb` | HTTPS (or HTTP for smoke), `/health` health check |
| ECS cluster | `zim-tourism-staging` | Fargate |
| API task family | `zim-tourism-api-staging` (container `api`) | 2+ tasks behind the ALB |
| Worker task family | `zim-tourism-worker-staging` (container `api`) | workers + backups |
| ECS service | `zim-tourism-api-staging-service` | rolling deploys via CI |
| Alertmanager | `zim-tourism-staging-alertmanager-service` (when `alertmanagerEnabled`) | Alertmanager API/UI behind `/alertmanager`, gated by a bearer token |
| EventBridge Scheduler | `zim-tourism-staging-worker` (`rate(1 minute)`), `zim-tourism-staging-backup` (`cron(30 2 * * ? *)`) | 13 job heartbeats + S3 backup |
| S3 bucket | `zim-tourism-staging-backups-<account>-<region>` | encrypted backup archives (OPS-4) |
| Secrets Manager | `zim-tourism-staging/runtime`, `zim-tourism-staging/ghcr` | runtime credentials + registry pull |
| CloudWatch log groups | `/ecs/zim-tourism-staging-api`, `/ecs/zim-tourism-staging-worker` | task logs |

The stack creates secret **containers only** (with `CHANGE_ME` placeholders).
Values are written separately, so no credential is committed or stored in the
CloudFormation template.

## Prerequisites

- AWS CLI with credentials for the target account (the project uses the
  `zim-tourism` profile in `eu-north-1`).
- Node 26 (already required by the app).
- A MongoDB Atlas M10-class cluster with continuous backup/PITR in the same
  region, and a least-privilege app user. Atlas is billed separately and is
  **not** covered by AWS credits — see AWS_STAGING_SETUP.md §1.
- A fine-grained GitHub token with `read:packages` if the
  `ghcr.io/phil23-4/api-tourism` package is private.
- Optional but recommended: a Route 53 hosted zone and a subdomain such as
  `staging-api.example.com`. Without a domain the ALB serves HTTP only, which
  the CI deploy workflow rejects.

## Deploy

`account` and `region` resolve in this order: `-c account` / `-c region` (CLI), then
[cdk.json](./cdk.json) context (defaults `341907317944` / `eu-north-1`), then the
environment (`CDK_DEFAULT_ACCOUNT`/`CDK_DEFAULT_REGION`, `AWS_REGION`), then the active
AWS profile in `~/.aws/config` (`AWS_PROFILE`, defaulting to `zim-tourism`).

```bash
cd infra
npm install                        # or: yarn install

# one-time per account/region
npx cdk bootstrap aws://341907317944/eu-north-1

# create the environment
AWS_PROFILE=zim-tourism npx cdk deploy \
  -c domainName=staging-api.example.com \
  -c hostedZoneId=Z0000000000000000000 -c hostedZoneName=example.com
```

Pass `-c account=<id>` to override the resolved account explicitly. Use
`-c certificateArn=arn:aws:acm:...` instead of `-c hostedZoneId` to attach an
existing certificate. Other useful context values (`natGateways`,
`initialDesiredCount`, `imageReference`, `privateRegistry`, `clientUrl`,
`corsOrigins`, `otelEndpoint`, `backupRetentionDays`, `schedulesEnabled`,
`emailFrom`, `mailtrapCategory`, `cloudName`, `cloudProject`,
`stripeCaptureMethod`, `stripeSupportedCurrencies`, `paynowSupportedCurrencies`,
`alertmanagerEnabled`, `alertmanagerImage`, `alertmanagerTokenParameter`,
`jwtIssuer`, `jwtAudience`) are documented in
[lib/config.ts](./lib/config.ts) and default to sensible staging values. To
bootstrap before a MongoDB URL exists, deploy with
`-c initialDesiredCount=0 -c schedulesEnabled=false`, seed `MONGODB_URL`, then
re-deploy with `-c initialDesiredCount=2 -c schedulesEnabled=true`.

When `alertmanagerEnabled=true`, create the SSM String parameter named by
`alertmanagerTokenParameter` (default `/zim-tourism/staging/alertmanager-token`)
first. The `/alertmanager` ALB route only forwards requests whose
`Authorization` header is exactly `Bearer <parameter value>`; set the GitHub
`STAGING_ALERTMANAGER_URL` (`https://<domain>/alertmanager`) and
`STAGING_ALERTMANAGER_TOKEN` secrets to the same values.

Then seed the credentials (values copied from
[deploy/production.env.example](../deploy/production.env.example), replacing every
`CHANGE_ME`):

```bash
cp ../deploy/production.env.example .env.staging   # git-ignored; fill it in
node scripts/seed-secrets.js --env-file .env.staging \
  --region eu-north-1 --profile zim-tourism \
  --ghcr-user <github-user> --ghcr-token <read:packages token>
```

`JWT_SECRET`, `MFA_ENCRYPTION_KEY`, `METRICS_TOKEN` and `BACKUP_ENCRYPTION_KEY`
are generated automatically if left as `CHANGE_ME`; `MONGODB_URL` is required.

## Wire the GitHub `staging` environment

After `cdk deploy`, copy the stack outputs into **Settings → Environments →
`staging`** (see AWS_STAGING_SETUP.md §7 for the OIDC role):

| Stack output / value | GitHub secret |
| --- | --- |
| `ClusterName` | `ECS_CLUSTER` |
| `ServiceName` | `ECS_SERVICE` |
| `ApiTaskDefinitionFamily` | `ECS_TASK_DEFINITION` |
| `WorkerTaskDefinitionFamily` | `ECS_WORKER_TASK_DEFINITION` |
| `StagingBaseUrl` | `STAGING_BASE_URL` |
| region (`eu-north-1`) | `AWS_REGION` |
| seeded `METRICS_TOKEN` | `STAGING_METRICS_TOKEN` |
| `GitHubDeployRoleArn` | `AWS_STAGING_DEPLOY_ROLE_ARN` |

Also set `STAGING_ADMIN_TOKEN`, `STAGING_ALERTMANAGER_URL` and
`STAGING_ALERTMANAGER_TOKEN`, plus Atlas and Sentry access where the app needs it.

## First deploy and rollback

The task definitions are created with a bootstrap image; the CI workflow pins the
real immutable digest:

```bash
gh workflow run release.yml                       # publish v1.0.0-rc.1 from master
gh workflow run deploy-staging-ecs.yml \
  -f version=v1.0.0-rc.1 -f reason=VAL-1-staging
```

Roll back by dispatching with the previous published version — this pins the
previous digest, never `latest`.

## Notes

- `cdk deploy` re-asserts the service's *initial* task-definition revision. Run
  CI deploys (not `cdk deploy`) once the environment is live, or expect the
  revision to reset.
- EventBridge Scheduler targets the worker **family**, so CI-registered worker
  revisions are picked up automatically.
- Approximate always-on cost: ALB + 2 Fargate tasks + 1 NAT ≈ `$60–120/month`;
  AWS credits cover roughly one month of that.
- Tear down with `npx cdk destroy` (the S3 bucket and Secrets Manager secrets are
  `RETAIN` and must be removed manually).
