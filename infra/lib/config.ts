import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as cdk from 'aws-cdk-lib';

/**
 * Resolved configuration for the AWS staging stack. Values come from CDK
 * context (`-c key=value` / cdk.json) or the standard CDK_DEFAULT_* environment
 * variables, so nothing sensitive is ever stored in the template.
 */
export interface StagingConfig {
  readonly account: string;
  readonly region: string;
  readonly appName: string;
  readonly environmentName: string;
  /** Public API hostname, e.g. staging-api.example.com. Unset for ALB-only smoke runs. */
  readonly domainName?: string;
  /** Existing ACM certificate ARN to attach to the HTTPS listener. */
  readonly certificateArn?: string;
  /** Route 53 hosted zone id; when set the stack creates/validates the certificate and DNS alias. */
  readonly hostedZoneId?: string;
  /** Route 53 hosted zone name (e.g. example.com). Required with hostedZoneId to derive the record name. */
  readonly hostedZoneName?: string;
  /** Frontend origin allowed by CORS. Defaults to the API origin for staging smoke runs. */
  readonly clientUrl?: string;
  /** Comma-separated CORS origins. Defaults to clientUrl. */
  readonly corsOrigins?: string;
  /** Immutable image reference used by the bootstrap task definitions. CI replaces it on the first deploy. */
  readonly imageReference: string;
  /** True when the GHCR package is private and the task needs pull credentials. */
  readonly privateRegistry: boolean;
  readonly initialDesiredCount: number;
  readonly natGateways: number;
  readonly backupRetentionDays: number;
  /** Set false for a placeholder-secret bootstrap so schedules do not launch tasks before MongoDB exists. */
  readonly schedulesEnabled: boolean;
  readonly otelEndpoint?: string;
  readonly release: string;
  readonly emailFrom?: string;
  readonly mailtrapCategory?: string;
  readonly cloudName?: string;
  readonly cloudProject?: string;
  readonly stripeCaptureMethod?: string;
  readonly stripeSupportedCurrencies?: string;
  readonly paynowSupportedCurrencies?: string;
  /** GitHub repository (owner/name) allowed to assume the staging deploy role via OIDC. */
  readonly githubRepository: string;
  /** GitHub environment whose deployments may assume the staging deploy role. */
  readonly githubEnvironment: string;
  /** Deploy the staging Alertmanager service and its bearer-token-gated ALB route. */
  readonly alertmanagerEnabled: boolean;
  /** Image reference for Alertmanager (pinned by default). */
  readonly alertmanagerImage: string;
  /** SSM String parameter holding the bearer token allowed to reach Alertmanager. */
  readonly alertmanagerTokenParameter: string;
  /** Optional trusted JWT issuer/audience claims set on every API/worker task. */
  readonly jwtIssuer?: string;
  readonly jwtAudience?: string;
}

const contextString = (app: cdk.App, key: string, fallback?: string): string | undefined => {
  const value = app.node.tryGetContext(key);
  if (value === undefined || value === null || value === '') {
    return fallback;
  }
  return String(value);
};

const contextNumber = (app: cdk.App, key: string, fallback: number): number => {
  const value = contextString(app, key);
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Context "${key}" must be a positive number, received "${value}"`);
  }
  return parsed;
};

const contextNonNegativeNumber = (app: cdk.App, key: string, fallback: number): number => {
  const value = contextString(app, key);
  if (value === undefined) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Context "${key}" must be a non-negative number, received "${value}"`);
  }
  return parsed;
};

const contextBoolean = (app: cdk.App, key: string, fallback: boolean): boolean => {
  const value = contextString(app, key);
  if (value === undefined) {
    return fallback;
  }
  return value.toLowerCase() === 'true';
};

const requireValue = (value: string | undefined, message: string): string => {
  if (!value) {
    throw new Error(message);
  }
  return value;
};

interface AwsProfileInfo {
  readonly region?: string;
  readonly account?: string;
}

/**
 * Best-effort read of `~/.aws/config` for the active profile so region/account
 * do not have to be passed as `-c` context. The CDK CLI normally exports
 * CDK_DEFAULT_ACCOUNT/REGION, but that is unavailable in shells whose
 * credentials resolve outside the CLI (for example `aws login` sessions).
 */
const readAwsProfile = (profile: string): AwsProfileInfo => {
  let region: string | undefined;
  let account: string | undefined;
  let text: string;
  try {
    text = fs.readFileSync(path.join(os.homedir(), '.aws', 'config'), 'utf8');
  } catch {
    return {};
  }
  let current = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) {
      continue;
    }
    const section = line.match(/^\[(?:profile\s+)?(.+?)\]$/);
    if (section) {
      current = section[1].trim();
      continue;
    }
    if (current !== profile) {
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (!kv) {
      continue;
    }
    const key = kv[1].trim();
    const value = kv[2].trim();
    if (key === 'region') {
      region = value;
    } else if (key === 'sso_account_id') {
      account = value;
    } else if (key === 'login_session') {
      const match = value.match(/arn:[^:]*:iam::(\d{12}):/);
      if (match) {
        account = match[1];
      }
    }
  }
  return { region, account };
};

export const loadConfig = (app: cdk.App): StagingConfig => {
  const appName = requireValue(contextString(app, 'appName', 'zim-tourism'), 'appName is required');
  const environmentName = requireValue(contextString(app, 'environmentName', 'staging'), 'environmentName is required');
  const profile = process.env.AWS_PROFILE || 'zim-tourism';
  const profileInfo = readAwsProfile(profile);
  const region = requireValue(
    contextString(app, 'region') ||
      process.env.CDK_DEFAULT_REGION ||
      process.env.AWS_REGION ||
      process.env.AWS_DEFAULT_REGION ||
      profileInfo.region ||
      'af-south-1',
    'region is required (pass -c region=<aws-region> or set CDK_DEFAULT_REGION)'
  );
  const account = requireValue(
    contextString(app, 'account') || process.env.CDK_DEFAULT_ACCOUNT || process.env.AWS_ACCOUNT_ID || profileInfo.account,
    `account is required (pass -c account=<id>, set CDK_DEFAULT_ACCOUNT, or configure AWS profile "${profile}")`
  );

  const domainName = contextString(app, 'domainName');
  const certificateArn = contextString(app, 'certificateArn');
  const hostedZoneId = contextString(app, 'hostedZoneId');
  const hostedZoneName = contextString(app, 'hostedZoneName');

  if (domainName && !certificateArn && !hostedZoneId) {
    throw new Error(
      'When domainName is set, provide certificateArn (existing ACM cert) or hostedZoneId (create + validate the cert).'
    );
  }
  if (!domainName && (certificateArn || hostedZoneId)) {
    throw new Error('certificateArn/hostedZoneId require domainName so the certificate has a matching listener.');
  }
  if (hostedZoneId && !hostedZoneName) {
    throw new Error('hostedZoneName (e.g. example.com) is required when hostedZoneId is set.');
  }
  if (domainName && hostedZoneName && !domainName.endsWith(hostedZoneName)) {
    throw new Error(`domainName "${domainName}" must be inside hosted zone "${hostedZoneName}".`);
  }

  return {
    account,
    region,
    appName,
    environmentName,
    domainName,
    certificateArn,
    hostedZoneId,
    hostedZoneName,
    clientUrl: contextString(app, 'clientUrl'),
    corsOrigins: contextString(app, 'corsOrigins'),
    imageReference: requireValue(
      contextString(app, 'imageReference', 'ghcr.io/phil23-4/api-tourism:staging-bootstrap'),
      'imageReference is required'
    ),
    privateRegistry: contextBoolean(app, 'privateRegistry', true),
    initialDesiredCount: contextNonNegativeNumber(app, 'initialDesiredCount', 2),
    natGateways: contextNumber(app, 'natGateways', 1),
    backupRetentionDays: contextNumber(app, 'backupRetentionDays', 35),
    schedulesEnabled: contextBoolean(app, 'schedulesEnabled', true),
    otelEndpoint: contextString(app, 'otelEndpoint'),
    release: contextString(app, 'release', 'staging-bootstrap')!,
    emailFrom: contextString(app, 'emailFrom'),
    mailtrapCategory: contextString(app, 'mailtrapCategory'),
    cloudName: contextString(app, 'cloudName'),
    cloudProject: contextString(app, 'cloudProject'),
    stripeCaptureMethod: contextString(app, 'stripeCaptureMethod'),
    stripeSupportedCurrencies: contextString(app, 'stripeSupportedCurrencies'),
    paynowSupportedCurrencies: contextString(app, 'paynowSupportedCurrencies'),
    githubRepository: contextString(app, 'githubRepository', 'phil23-4/api-tourism')!,
    githubEnvironment: contextString(app, 'githubEnvironment', 'staging')!,
    alertmanagerEnabled: contextBoolean(app, 'alertmanagerEnabled', false),
    alertmanagerImage: contextString(
      app,
      'alertmanagerImage',
      'prom/alertmanager@sha256:4e3d029e69c7f61dd53a2b31a3dc427a2b81736cffca185c0854075e07969e36'
    )!,
    alertmanagerTokenParameter: contextString(app, 'alertmanagerTokenParameter', '/zim-tourism/staging/alertmanager-token')!,
    jwtIssuer: contextString(app, 'jwtIssuer'),
    jwtAudience: contextString(app, 'jwtAudience'),
  };
};
