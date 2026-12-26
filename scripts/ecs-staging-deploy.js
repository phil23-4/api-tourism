/* eslint-disable no-console, no-restricted-syntax, no-await-in-loop, security/detect-non-literal-fs-filename */
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { execFileSync } = require('child_process');

const region = process.env.AWS_REGION;
const cluster = process.env.ECS_CLUSTER;
const service = process.env.ECS_SERVICE;
const apiTaskDefinition = process.env.ECS_TASK_DEFINITION;
const workerTaskDefinition = process.env.ECS_WORKER_TASK_DEFINITION || '';
const containerName = process.env.ECS_CONTAINER_NAME || 'api';
const stagingBase = (process.env.STAGING_BASE_URL || '').replace(/\/+$/, '');
const manifestPath = process.env.RELEASE_MANIFEST;
const version = process.env.RELEASE_VERSION;
const pollIntervalMs = Number(process.env.ECS_DEPLOY_POLL_MS || 10000);
const timeoutMs = Number(process.env.ECS_DEPLOY_TIMEOUT_MS || 900000);
const awsBin = process.env.AWS_CLI || 'aws';

// register-task-definition rejects read-only fields returned by
// describe-task-definition, so a revision is rebuilt from this allow-list only.
const MUTABLE_TASK_DEF_KEYS = [
  'family',
  'taskRoleArn',
  'executionRoleArn',
  'networkMode',
  'containerDefinitions',
  'volumes',
  'placementConstraints',
  'requiresCompatibilities',
  'cpu',
  'memory',
  'runtimePlatform',
  'ephemeralStorage',
  'proxyConfiguration',
  'inferenceAccelerators',
  'pidMode',
  'ipcMode',
  'tags',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const aws = (args) => {
  const output = execFileSync(awsBin, [...args, '--region', region, '--output', 'json'], { encoding: 'utf8' });
  return output.trim() ? JSON.parse(output) : null;
};

const request = (urlString) =>
  new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(
      url,
      { method: 'GET', headers: { Accept: 'application/json' }, timeout: 30000 },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          text += chunk;
        });
        response.on('end', () => {
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch (error) {
            parsed = null;
          }
          resolve({ statusCode: response.statusCode, body: parsed, text });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`Request timed out: ${url.origin}${url.pathname}`)));
    req.on('error', reject);
    req.end();
  });

const registerRevision = (family, imageReference) => {
  const current = aws(['ecs', 'describe-task-definition', '--task-definition', family]).taskDefinition;
  const hasContainer = current.containerDefinitions.some((definition) => definition.name === containerName);
  if (!hasContainer) {
    throw new Error(`Task definition ${family} has no container named ${containerName}`);
  }
  const payload = {};
  for (const key of MUTABLE_TASK_DEF_KEYS) {
    if (current[key] !== undefined) payload[key] = current[key];
  }
  payload.containerDefinitions = current.containerDefinitions.map((definition) =>
    definition.name === containerName ? { ...definition, image: imageReference } : definition
  );
  const registered = aws(['ecs', 'register-task-definition', '--cli-input-json', JSON.stringify(payload)]).taskDefinition;
  const target = registered.containerDefinitions.find((definition) => definition.name === containerName);
  if (!target || target.image !== imageReference) {
    throw new Error(`Registered task definition ${family} did not pin the released image digest`);
  }
  return registered;
};

const waitForServiceStable = async (expectedTaskDefinitionArn) => {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt += 1;
    const described = aws(['ecs', 'describe-services', '--cluster', cluster, '--services', service]).services || [];
    const current = described[0];
    if (!current) throw new Error(`ECS service ${service} was not found in cluster ${cluster}`);
    const primary = (current.deployments || []).find((deployment) => deployment.status === 'PRIMARY');
    console.log(
      `Waiting for ECS service ${service} rollout=${primary ? primary.rolloutState : 'unknown'} running=${
        current.runningCount
      }/${current.desiredCount} (attempt ${attempt})`
    );
    if (
      primary &&
      primary.rolloutState === 'COMPLETED' &&
      current.runningCount === current.desiredCount &&
      current.taskDefinition === expectedTaskDefinitionArn
    ) {
      return current;
    }
    await sleep(pollIntervalMs);
  }
  throw new Error(`ECS service ${service} did not stabilize within ${timeoutMs}ms`);
};

const waitForStaging = async () => {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt += 1;
    const health = await request(`${stagingBase}/health`);
    const ready = await request(`${stagingBase}/ready`);
    if (
      health.statusCode === 200 &&
      ready.statusCode === 200 &&
      health.body &&
      health.body.status === 'ok' &&
      ready.body &&
      ready.body.status === 'ok' &&
      ready.body.database === 'connected'
    ) {
      return { attempt, health: health.body.status, ready: ready.body.status, database: ready.body.database };
    }
    console.log(`Waiting for staging /health=${health.statusCode} /ready=${ready.statusCode} (attempt ${attempt})`);
    await sleep(pollIntervalMs);
  }
  throw new Error(`Staging did not become healthy within ${timeoutMs}ms`);
};

const run = async () => {
  if (!region) throw new Error('AWS_REGION is required');
  if (!cluster) throw new Error('ECS_CLUSTER is required');
  if (!service) throw new Error('ECS_SERVICE is required');
  if (!apiTaskDefinition) throw new Error('ECS_TASK_DEFINITION is required');
  if (!stagingBase) throw new Error('STAGING_BASE_URL is required');
  if (!manifestPath) throw new Error('RELEASE_MANIFEST is required');
  if (!version) throw new Error('RELEASE_VERSION is required');
  if (!stagingBase.startsWith('https://') && process.env.ECS_ALLOW_LOCAL_BASE_URL !== 'true') {
    throw new Error('STAGING_BASE_URL must use HTTPS');
  }

  const manifest = JSON.parse(fs.readFileSync(path.resolve(manifestPath), 'utf8'));
  if (manifest.version !== version) throw new Error('Release manifest version does not match RELEASE_VERSION');
  if (!/^sha256:[0-9a-f]{64}$/.test(manifest.imageDigest || '')) throw new Error('Release manifest has an invalid digest');
  if (!String(manifest.imageReference || '').endsWith(`@${manifest.imageDigest}`)) {
    throw new Error('Release manifest imageReference does not match imageDigest');
  }
  if (!/^[0-9a-f]{40}$/.test(manifest.commitSha || '')) throw new Error('Release manifest has an invalid commitSha');

  const startedAt = Date.now();
  const apiRevision = registerRevision(apiTaskDefinition, manifest.imageReference);
  console.log(`Registered ${apiTaskDefinition} revision ${apiRevision.revision} pinned to ${manifest.imageDigest}`);

  let workerRevision = null;
  if (workerTaskDefinition) {
    workerRevision = registerRevision(workerTaskDefinition, manifest.imageReference);
    console.log(`Registered ${workerTaskDefinition} revision ${workerRevision.revision} pinned to ${manifest.imageDigest}`);
  }

  aws([
    'ecs',
    'update-service',
    '--cluster',
    cluster,
    '--service',
    service,
    '--task-definition',
    apiRevision.taskDefinitionArn,
  ]);
  console.log(`Updated ECS service ${service} to ${apiRevision.taskDefinitionArn}`);

  const stable = await waitForServiceStable(apiRevision.taskDefinitionArn);
  const readiness = await waitForStaging();

  const result = {
    ok: true,
    version,
    commitSha: manifest.commitSha,
    imageReference: manifest.imageReference,
    imageDigest: manifest.imageDigest,
    awsRegion: region,
    ecsCluster: cluster,
    ecsService: service,
    ecsTaskDefinition: apiRevision.taskDefinitionArn,
    ecsWorkerTaskDefinition: workerRevision ? workerRevision.taskDefinitionArn : undefined,
    ecsRunningCount: stable.runningCount,
    ecsDesiredCount: stable.desiredCount,
    stagingBaseUrl: stagingBase,
    readiness,
    elapsedMs: Date.now() - startedAt,
  };
  if (process.env.ECS_DEPLOY_REPORT_PATH) {
    const reportPath = path.resolve(process.env.ECS_DEPLOY_REPORT_PATH);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(result, null, 2)}\n`);
  }
  console.log(JSON.stringify(result, null, 2));
};

run().catch((error) => {
  console.error(`ECS staging deployment failed: ${error.message}`);
  process.exit(1);
});
