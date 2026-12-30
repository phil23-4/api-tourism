import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53Targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';

import secretKeys from '../secret-keys.json';
import { StagingConfig } from './config';

const SECRET_ENV_NAMES = secretKeys.secretEnvNames;
const CONTAINER_NAME = 'api';
const CONTAINER_PORT = 3000;

export interface StagingStackProps extends cdk.StackProps {
  readonly config: StagingConfig;
}

/**
 * Provisions the AWS staging environment fixed by ADR 0001: immutable images on
 * a managed container platform, a managed replica set with PITR (Atlas, created
 * outside this stack), and workers running from the same released digest.
 *
 * Kept deliberately aligned with docs/AWS_STAGING_SETUP.md and the CI deploy
 * script (scripts/ecs-staging-deploy.js): the API task family carries a container
 * named "api", the worker family reuses that container name, and EventBridge
 * Scheduler targets the worker *family* so newer revisions are picked up.
 */
export class StagingStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: StagingStackProps) {
    super(scope, id, props);
    const { config } = props;

    const namePrefix = `${config.appName}-${config.environmentName}`;

    // ------------------------------------------------------------------ network
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: config.natGateways,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'private', subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS, cidrMask: 24 },
      ],
    });

    // ------------------------------------------------------------------ storage
    const backupBucket = new s3.Bucket(this, 'BackupBucket', {
      bucketName: `${namePrefix}-backups-${config.account}-${config.region}`,
      encryption: s3.BucketEncryption.S3_MANAGED,
      versioned: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [
        {
          id: 'expire-backup-archives',
          expiration: cdk.Duration.days(config.backupRetentionDays),
          noncurrentVersionExpiration: cdk.Duration.days(config.backupRetentionDays),
        },
      ],
    });

    // ------------------------------------------------------------------ logging
    const apiLogGroup = new logs.LogGroup(this, 'ApiLogGroup', {
      logGroupName: `/ecs/${namePrefix}-api`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const workerLogGroup = new logs.LogGroup(this, 'WorkerLogGroup', {
      logGroupName: `/ecs/${namePrefix}-worker`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // ------------------------------------------------------------------ secrets
    // Containers only. Values are written by infra/scripts/seed-secrets.js so no
    // credential is ever committed or stored in the CloudFormation template.
    const runtimeSecret = new secretsmanager.Secret(this, 'RuntimeSecret', {
      secretName: `${namePrefix}/runtime`,
      description: `${namePrefix} runtime credentials injected into the API and worker tasks`,
      secretObjectValue: Object.fromEntries(
        SECRET_ENV_NAMES.map((key): [string, cdk.SecretValue] => [key, cdk.SecretValue.unsafePlainText('CHANGE_ME')])
      ),
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const ghcrSecret = new secretsmanager.Secret(this, 'GhcrSecret', {
      secretName: `${namePrefix}/ghcr`,
      description: 'Read-only GitHub Container Registry credentials for pulling the release image',
      secretObjectValue: {
        username: cdk.SecretValue.unsafePlainText('CHANGE_ME'),
        password: cdk.SecretValue.unsafePlainText('CHANGE_ME'),
      },
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ------------------------------------------------------------------ load balancer
    const albSecurityGroup = new ec2.SecurityGroup(this, 'AlbSecurityGroup', {
      vpc,
      description: `${namePrefix} ALB ingress`,
      allowAllOutbound: true,
    });
    albSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'HTTP (redirected to HTTPS)');
    albSecurityGroup.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'HTTPS');

    const alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      vpc,
      internetFacing: true,
      securityGroup: albSecurityGroup,
      loadBalancerName: `${namePrefix}-alb`,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
    });
    alb.setAttribute('idle_timeout.timeout_seconds', '60');
    alb.setAttribute('routing.http.drop_invalid_header_fields.enabled', 'true');

    const targetGroup = new elbv2.ApplicationTargetGroup(this, 'ApiTargetGroup', {
      vpc,
      port: CONTAINER_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      targetGroupName: `${namePrefix}-api-tg`,
      deregistrationDelay: cdk.Duration.seconds(30),
      healthCheck: {
        path: '/health',
        healthyHttpCodes: '200',
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 3,
      },
    });

    const apiOrigin = config.domainName ? `https://${config.domainName}` : `http://${alb.loadBalancerDnsName}`;
    const clientUrl = config.clientUrl ?? apiOrigin;
    const corsOrigins = config.corsOrigins ?? clientUrl;
    let httpsListener: elbv2.ApplicationListener | undefined;

    if (config.certificateArn) {
      httpsListener = alb.addListener('HttpsListener', {
        port: 443,
        certificates: [elbv2.ListenerCertificate.fromArn(config.certificateArn)],
        defaultTargetGroups: [targetGroup],
      });
    } else if (config.hostedZoneId) {
      const zone = route53.HostedZone.fromHostedZoneAttributes(this, 'Zone', {
        hostedZoneId: config.hostedZoneId,
        zoneName: config.hostedZoneName!,
      });
      const certificate = new acm.Certificate(this, 'Certificate', {
        domainName: config.domainName!,
        validation: acm.CertificateValidation.fromDns(zone),
      });
      httpsListener = alb.addListener('HttpsListener', {
        port: 443,
        certificates: [certificate],
        defaultTargetGroups: [targetGroup],
      });
      const recordSuffix = `.${config.hostedZoneName}`;
      const recordName = config.domainName!.endsWith(recordSuffix)
        ? config.domainName!.slice(0, -recordSuffix.length)
        : config.domainName!;
      new route53.ARecord(this, 'ApiAliasRecord', {
        zone,
        recordName,
        target: route53.RecordTarget.fromAlias(new route53Targets.LoadBalancerTarget(alb)),
      });
    } else {
      // Bootstrap/smoke mode: no domain configured yet, so serve HTTP only.
      alb.addListener('HttpListener', {
        port: 80,
        defaultTargetGroups: [targetGroup],
      });
      cdk.Annotations.of(this).addWarning(
        'No domainName configured: the staging ALB serves HTTP only and the ECS deploy workflow requires HTTPS. ' +
          'Re-deploy with -c domainName=... plus certificateArn or hostedZoneId for the VAL-1 gate.'
      );
    }

    if (config.certificateArn || config.hostedZoneId) {
      // Reuse the HTTP listener's logical ID so enabling TLS updates the
      // existing port-80 listener in place instead of creating a conflicting
      // listener before the old one is deleted.
      alb.addListener('HttpListener', {
        port: 80,
        defaultAction: elbv2.ListenerAction.redirect({ protocol: 'HTTPS', port: '443', permanent: true }),
      });
    }

    // ------------------------------------------------------------------ cluster + IAM
    const cluster = new ecs.Cluster(this, 'Cluster', {
      vpc,
      clusterName: namePrefix,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    const apiTask = new ecs.FargateTaskDefinition(this, 'ApiTaskDefinition', {
      family: `${namePrefix}-api`,
      cpu: 512,
      memoryLimitMiB: 1024,
    });
    const workerTask = new ecs.FargateTaskDefinition(this, 'WorkerTaskDefinition', {
      family: `${namePrefix}-worker`,
      cpu: 512,
      memoryLimitMiB: 1024,
    });

    // The ECS agent fetches valueFrom secrets with the execution role, which is
    // created lazily on first use.
    runtimeSecret.grantRead(apiTask.obtainExecutionRole());
    runtimeSecret.grantRead(workerTask.obtainExecutionRole());
    if (config.privateRegistry) {
      ghcrSecret.grantRead(apiTask.obtainExecutionRole());
      ghcrSecret.grantRead(workerTask.obtainExecutionRole());
    }
    // Backup archives are written to (and restored from) S3 by the worker task.
    backupBucket.grantReadWrite(workerTask.taskRole);

    const runtimeSecrets: { [key: string]: ecs.Secret } = {};
    for (const key of SECRET_ENV_NAMES) {
      runtimeSecrets[key] = ecs.Secret.fromSecretsManager(runtimeSecret, key);
    }

    const environment: { [key: string]: string } = {
      NODE_ENV: 'production',
      PORT: String(CONTAINER_PORT),
      CLIENT_URL: clientUrl,
      PUBLIC_API_URL: `${apiOrigin}/v1`,
      CORS_ORIGINS: corsOrigins,
      TRUST_PROXY: '1',
      HTTP_REQUEST_TIMEOUT_MS: '30000',
      HTTP_HEADERS_TIMEOUT_MS: '15000',
      HTTP_KEEP_ALIVE_TIMEOUT_MS: '5000',
      HTTP_MAX_HEADERS_COUNT: '200',
      HTTP_BODY_LIMIT: '1mb',
      HTTP_PARAMETER_LIMIT: '1000',
      MFA_ENCRYPTION_KEY_ID: 'v1',
      BCRYPT_COST: '10',
      PAYMENTS_MOCK: 'false',
      NOTIFICATIONS_MOCK: 'false',
      EXPORT_LEASE_SECONDS: '300',
      WORKER_LEASE_SECONDS: '60',
      WORKER_INPROCESS_ENABLED: 'true',
      WORKER_INPROCESS_INTERVAL_SECONDS: '60',
      UNSUBSCRIBE_TOKEN_MINUTES: '60',
      EXPORT_RETENTION_DAYS: '7',
      METRICS_ENABLED: 'true',
      OTEL_ENABLED: config.otelEndpoint ? 'true' : 'false',
      OTEL_SERVICE_NAME: `${namePrefix}-api`,
      OTEL_SAMPLE_RATE: '0.1',
      SENTRY_ENVIRONMENT: config.environmentName,
      RELEASE: config.release,
      AWS_REGION: this.region,
      BACKUP_OUTPUT_DIR: `s3://${backupBucket.bucketName}/mongodb`,
      BACKUP_DESTINATION: `s3://${backupBucket.bucketName}/mongodb`,
      BACKUP_RETENTION_DAYS: String(config.backupRetentionDays),
    };
    if (config.otelEndpoint) {
      environment.OTEL_EXPORTER_OTLP_ENDPOINT = config.otelEndpoint;
    }
    // Non-secret provider settings come from CDK context so the task
    // definitions carry them; credentials stay in Secrets Manager.
    const optionalEnvironment: { [key: string]: string | undefined } = {
      EMAIL_FROM: config.emailFrom,
      MAILTRAP_CATEGORY: config.mailtrapCategory,
      CLOUD_NAME: config.cloudName,
      CLOUD_PROJECT: config.cloudProject,
      STRIPE_CAPTURE_METHOD: config.stripeCaptureMethod,
      STRIPE_SUPPORTED_CURRENCIES: config.stripeSupportedCurrencies,
      PAYNOW_SUPPORTED_CURRENCIES: config.paynowSupportedCurrencies,
      JWT_ISSUER: config.jwtIssuer,
      JWT_AUDIENCE: config.jwtAudience,
    };
    for (const [key, value] of Object.entries(optionalEnvironment)) {
      if (value) {
        environment[key] = value;
      }
    }

    const image = ecs.ContainerImage.fromRegistry(config.imageReference, {
      credentials: config.privateRegistry ? ghcrSecret : undefined,
    });

    apiTask.addContainer(CONTAINER_NAME, {
      image,
      environment,
      secrets: runtimeSecrets,
      portMappings: [{ containerPort: CONTAINER_PORT }],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'api', logGroup: apiLogGroup }),
      healthCheck: {
        command: ['CMD-SHELL', `wget -q -O - http://127.0.0.1:${CONTAINER_PORT}/health || exit 1`],
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        retries: 3,
        startPeriod: cdk.Duration.seconds(60),
      },
    });

    // The worker reuses the "api" container name because the CI deploy script
    // rebuilds every revision by matching that container.
    workerTask.addContainer(CONTAINER_NAME, {
      image,
      environment,
      secrets: runtimeSecrets,
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'worker', logGroup: workerLogGroup }),
      command: ['node', 'scripts/run-worker.js'],
    });

    const workerSecurityGroup = new ec2.SecurityGroup(this, 'WorkerSecurityGroup', {
      vpc,
      description: `${namePrefix} worker/backup task egress`,
      allowAllOutbound: true,
    });

    // ------------------------------------------------------------------ service
    const apiSecurityGroup = new ec2.SecurityGroup(this, 'ApiSecurityGroup', {
      vpc,
      description: `${namePrefix} API task ingress`,
      allowAllOutbound: true,
    });
    apiSecurityGroup.addIngressRule(albSecurityGroup, ec2.Port.tcp(CONTAINER_PORT), 'From the ALB only');

    const service = new ecs.FargateService(this, 'ApiService', {
      cluster,
      taskDefinition: apiTask,
      serviceName: `${namePrefix}-api-service`,
      desiredCount: config.initialDesiredCount,
      securityGroups: [apiSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      assignPublicIp: false,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      healthCheckGracePeriod: cdk.Duration.seconds(120),
      circuitBreaker: { rollback: true },
    });
    service.attachToApplicationTargetGroup(targetGroup);

    // ------------------------------------------------------------------ alertmanager
    if (config.alertmanagerEnabled) {
      if (!httpsListener) {
        throw new Error('alertmanagerEnabled requires domainName plus certificateArn or hostedZoneId (HTTPS listener).');
      }
      const alertmanagerSecurityGroup = new ec2.SecurityGroup(this, 'AlertmanagerSecurityGroup', {
        vpc,
        description: `${namePrefix} Alertmanager ingress`,
        allowAllOutbound: true,
      });
      alertmanagerSecurityGroup.addIngressRule(albSecurityGroup, ec2.Port.tcp(9093), 'From the ALB only');

      const alertmanagerTargetGroup = new elbv2.ApplicationTargetGroup(this, 'AlertmanagerTargetGroup', {
        vpc,
        port: 9093,
        protocol: elbv2.ApplicationProtocol.HTTP,
        targetType: elbv2.TargetType.IP,
        targetGroupName: `${namePrefix}-am-tg`,
        deregistrationDelay: cdk.Duration.seconds(30),
        healthCheck: {
          path: '/alertmanager/-/healthy',
          healthyHttpCodes: '200',
          interval: cdk.Duration.seconds(30),
          timeout: cdk.Duration.seconds(5),
          healthyThresholdCount: 2,
          unhealthyThresholdCount: 3,
        },
      });

      const alertmanagerLogGroup = new logs.LogGroup(this, 'AlertmanagerLogGroup', {
        logGroupName: `/ecs/${namePrefix}-alertmanager`,
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      });
      const alertmanagerTask = new ecs.FargateTaskDefinition(this, 'AlertmanagerTaskDefinition', {
        family: `${namePrefix}-alertmanager`,
        cpu: 256,
        memoryLimitMiB: 512,
      });
      alertmanagerTask.addContainer('alertmanager', {
        image: ecs.ContainerImage.fromRegistry(config.alertmanagerImage),
        command: [
          '--config.file=/etc/alertmanager/alertmanager.yml',
          '--storage.path=/alertmanager',
          '--web.route-prefix=/alertmanager',
        ],
        portMappings: [{ containerPort: 9093 }],
        logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'alertmanager', logGroup: alertmanagerLogGroup }),
      });
      const alertmanagerService = new ecs.FargateService(this, 'AlertmanagerService', {
        cluster,
        taskDefinition: alertmanagerTask,
        serviceName: `${namePrefix}-alertmanager-service`,
        desiredCount: 1,
        securityGroups: [alertmanagerSecurityGroup],
        vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
        assignPublicIp: false,
        minHealthyPercent: 0,
        maxHealthyPercent: 200,
        healthCheckGracePeriod: cdk.Duration.seconds(60),
        circuitBreaker: { rollback: true },
      });
      alertmanagerService.attachToApplicationTargetGroup(alertmanagerTargetGroup);

      // Gate the Alertmanager route on an exact bearer token stored in SSM so
      // requests without it fall through to the API's default listener action.
      const alertmanagerToken = ssm.StringParameter.valueForStringParameter(this, config.alertmanagerTokenParameter);
      httpsListener.addAction('AlertmanagerRoute', {
        priority: 10,
        conditions: [
          elbv2.ListenerCondition.pathPatterns(['/alertmanager', '/alertmanager/*']),
          elbv2.ListenerCondition.httpHeader('authorization', [`Bearer ${alertmanagerToken}`]),
        ],
        action: elbv2.ListenerAction.forward([alertmanagerTargetGroup]),
      });
      new cdk.CfnOutput(this, 'AlertmanagerUrl', {
        value: `${apiOrigin}/alertmanager`,
        description: 'Bearer-token-gated staging Alertmanager base URL',
      });
    }

    // ------------------------------------------------------------------ workers + backups
    const schedulerRole = new iam.Role(this, 'SchedulerRole', {
      roleName: `${namePrefix}-scheduler`,
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com'),
      description: 'Lets EventBridge Scheduler run the staging worker and backup tasks',
    });
    // Family ARN without a revision so EventBridge Scheduler always runs the
    // latest worker revision registered by CI.
    const workerTaskFamilyArn = `arn:${this.partition}:ecs:${this.region}:${this.account}:task-definition/${namePrefix}-worker`;
    schedulerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ecs:RunTask'],
        resources: [workerTaskFamilyArn, `${workerTaskFamilyArn}:*`],
      })
    );
    schedulerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['iam:PassRole'],
        resources: [workerTask.taskRole.roleArn, workerTask.executionRole!.roleArn],
        conditions: { StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' } },
      })
    );

    // EventBridge Scheduler's templated ECS target takes the cluster ARN as the
    // target ARN and the task/network settings in ecsParameters. The raw RunTask
    // request body is not accepted in `input` (it rejects awsvpcConfiguration).
    const scheduleTarget = (command: string[]): scheduler.CfnSchedule.TargetProperty => ({
      arn: cluster.clusterArn,
      roleArn: schedulerRole.roleArn,
      ecsParameters: {
        taskDefinitionArn: workerTaskFamilyArn,
        launchType: 'FARGATE',
        networkConfiguration: {
          awsvpcConfiguration: {
            subnets: vpc.privateSubnets.map((subnet) => subnet.subnetId),
            securityGroups: [workerSecurityGroup.securityGroupId],
            assignPublicIp: 'DISABLED',
          },
        },
        propagateTags: 'TASK_DEFINITION',
      },
      input: JSON.stringify({ containerOverrides: [{ name: CONTAINER_NAME, command }] }),
    });

    new scheduler.CfnSchedule(this, 'WorkerSchedule', {
      name: `${namePrefix}-worker`,
      description: 'Runs the worker runtime every minute to populate every job heartbeat',
      scheduleExpression: 'rate(1 minute)',
      flexibleTimeWindow: { mode: 'OFF' },
      state: config.schedulesEnabled ? 'ENABLED' : 'DISABLED',
      target: scheduleTarget(['node', 'scripts/run-worker.js']),
    });

    new scheduler.CfnSchedule(this, 'BackupSchedule', {
      name: `${namePrefix}-backup`,
      description: 'Writes the encrypted MongoDB backup archive to S3 for the OPS-4 restore rehearsal',
      scheduleExpression: 'cron(30 2 * * ? *)',
      flexibleTimeWindow: { mode: 'OFF' },
      state: config.schedulesEnabled ? 'ENABLED' : 'DISABLED',
      target: scheduleTarget(['node', 'scripts/backup-mongo.js']),
    });

    // ------------------------------------------------------------------ GitHub OIDC deploy role
    const githubProvider = new iam.OpenIdConnectProvider(this, 'GitHubOidcProvider', {
      url: 'https://token.actions.githubusercontent.com',
      clientIds: ['sts.amazonaws.com'],
    });
    const githubDeployRole = new iam.Role(this, 'GitHubDeployRole', {
      roleName: `${namePrefix}-github-deploy`,
      description: 'Lets the GitHub staging environment deploy immutable releases to ECS via OIDC',
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(githubProvider.openIdConnectProviderArn, {
        StringEquals: {
          'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          'token.actions.githubusercontent.com:sub': `repo:${config.githubRepository}:environment:${config.githubEnvironment}`,
        },
      }),
    });
    const taskDefinitionFamilies = [`${namePrefix}-api`, `${namePrefix}-worker`].map(
      (family) => `arn:${this.partition}:ecs:${this.region}:${this.account}:task-definition/${family}`
    );
    githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        // DescribeTaskDefinition is not resource-scoped by ECS when called by family.
        actions: ['ecs:DescribeTaskDefinition'],
        resources: ['*'],
      })
    );
    githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ecs:RegisterTaskDefinition', 'ecs:TagResource'],
        resources: taskDefinitionFamilies.flatMap((arn) => [arn, `${arn}:*`]),
      })
    );
    githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ecs:DescribeServices', 'ecs:UpdateService'],
        resources: [service.serviceArn],
      })
    );
    githubDeployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['iam:PassRole'],
        resources: [
          apiTask.taskRole.roleArn,
          apiTask.executionRole!.roleArn,
          workerTask.taskRole.roleArn,
          workerTask.executionRole!.roleArn,
        ],
        conditions: { StringEquals: { 'iam:PassedToService': 'ecs-tasks.amazonaws.com' } },
      })
    );

    // ------------------------------------------------------------------ outputs
    new cdk.CfnOutput(this, 'ClusterName', { value: cluster.clusterName, description: 'GitHub staging secret ECS_CLUSTER' });
    new cdk.CfnOutput(this, 'ServiceName', { value: service.serviceName, description: 'GitHub staging secret ECS_SERVICE' });
    new cdk.CfnOutput(this, 'ApiTaskDefinitionFamily', {
      value: `${namePrefix}-api`,
      description: 'GitHub staging secret ECS_TASK_DEFINITION',
    });
    new cdk.CfnOutput(this, 'WorkerTaskDefinitionFamily', {
      value: `${namePrefix}-worker`,
      description: 'GitHub staging secret ECS_WORKER_TASK_DEFINITION',
    });
    new cdk.CfnOutput(this, 'StagingBaseUrl', { value: apiOrigin, description: 'GitHub staging secret STAGING_BASE_URL' });
    new cdk.CfnOutput(this, 'AlbDnsName', { value: alb.loadBalancerDnsName });
    new cdk.CfnOutput(this, 'RuntimeSecretName', { value: runtimeSecret.secretName });
    new cdk.CfnOutput(this, 'GhcrSecretName', { value: ghcrSecret.secretName });
    new cdk.CfnOutput(this, 'BackupBucketName', { value: backupBucket.bucketName });
    new cdk.CfnOutput(this, 'GitHubDeployRoleArn', {
      value: githubDeployRole.roleArn,
      description: 'GitHub staging secret AWS_STAGING_DEPLOY_ROLE_ARN',
    });
  }
}
