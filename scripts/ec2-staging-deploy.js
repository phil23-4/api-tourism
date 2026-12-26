/* eslint-disable no-console, no-restricted-syntax, no-await-in-loop, security/detect-non-literal-fs-filename */
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { execFileSync } = require('child_process');

const region = process.env.AWS_REGION;
const instanceId = process.env.EC2_INSTANCE_ID;
const appDir = process.env.EC2_APP_DIR || '/opt/zim-tourism';
const composeFiles =
  process.env.EC2_COMPOSE_FILES || '-f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.image.yml';
const serviceName = process.env.EC2_SERVICE_NAME || 'node-app';
const stagingBase = (process.env.STAGING_BASE_URL || '').replace(/\/+$/, '');
const manifestPath = process.env.RELEASE_MANIFEST;
const version = process.env.RELEASE_VERSION;
const pollIntervalMs = Number(process.env.EC2_DEPLOY_POLL_MS || 10000);
const timeoutMs = Number(process.env.EC2_DEPLOY_TIMEOUT_MS || 900000);
const awsBin = process.env.AWS_CLI || 'aws';

const TERMINAL_SSM_STATES = ['Success', 'Failed', 'Cancelled', 'TimedOut', 'Undeliverable', 'Terminated'];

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

const buildRemoteScript = (imageReference) =>
  [
    'set -euo pipefail',
    `cd ${appDir}`,
    `export IMAGE_REF='${imageReference}'`,
    `docker compose ${composeFiles} pull ${serviceName}`,
    `docker compose ${composeFiles} up -d --no-build --remove-orphans`,
    `container="$(docker compose ${composeFiles} ps -q ${serviceName} | head -n1)"`,
    'test -n "$container"',
    `actual="$(docker inspect --format '{{.Config.Image}}' "$container")"`,
    'if [ "$actual" != "$IMAGE_REF" ]; then',
    '  echo "running image $actual does not match $IMAGE_REF" >&2',
    '  exit 1',
    'fi',
    `docker compose ${composeFiles} ps`,
    'echo "deployed $IMAGE_REF"',
  ].join('\n');

const runRemoteDeploy = async (imageReference) => {
  const sent = aws([
    'ssm',
    'send-command',
    '--cli-input-json',
    JSON.stringify({
      DocumentName: 'AWS-RunShellScript',
      InstanceIds: [instanceId],
      Comment: `staging deploy ${version}`,
      Parameters: { commands: [buildRemoteScript(imageReference)] },
    }),
  ]);
  const commandId = sent.Command && sent.Command.CommandId;
  if (!commandId) throw new Error('SSM SendCommand did not return a command id');
  console.log(`Dispatched SSM command ${commandId} to ${instanceId}`);

  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt += 1;
    const invocation = aws(['ssm', 'get-command-invocation', '--command-id', commandId, '--instance-id', instanceId]);
    const status = invocation.Status;
    console.log(`SSM command ${commandId} status=${status} (attempt ${attempt})`);
    if (TERMINAL_SSM_STATES.includes(status)) {
      if (status !== 'Success') {
        throw new Error(`SSM command ${commandId} finished with ${status}: ${invocation.StandardErrorContent || ''}`);
      }
      return { commandId, status, responseCode: invocation.ResponseCode, output: invocation.StandardOutputContent };
    }
    await sleep(pollIntervalMs);
  }
  throw new Error(`SSM command ${commandId} did not complete within ${timeoutMs}ms`);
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
  if (!instanceId) throw new Error('EC2_INSTANCE_ID is required');
  if (!stagingBase) throw new Error('STAGING_BASE_URL is required');
  if (!manifestPath) throw new Error('RELEASE_MANIFEST is required');
  if (!version) throw new Error('RELEASE_VERSION is required');
  if (!stagingBase.startsWith('https://') && process.env.EC2_ALLOW_LOCAL_BASE_URL !== 'true') {
    throw new Error('STAGING_BASE_URL must use HTTPS');
  }

  const manifest = JSON.parse(fs.readFileSync(path.resolve(manifestPath), 'utf8'));
  if (manifest.version !== version) throw new Error('Release manifest version does not match RELEASE_VERSION');
  if (!/^sha256:[0-9a-f]{64}$/.test(manifest.imageDigest || '')) throw new Error('Release manifest has an invalid digest');
  if (!String(manifest.imageReference || '').endsWith(`@${manifest.imageDigest}`)) {
    throw new Error('Release manifest imageReference does not match imageDigest');
  }
  if (!/^[A-Za-z0-9._/-]+@sha256:[0-9a-f]{64}$/.test(manifest.imageReference)) {
    throw new Error('Release manifest imageReference is not a digest-pinned image reference');
  }
  if (!/^[0-9a-f]{40}$/.test(manifest.commitSha || '')) throw new Error('Release manifest has an invalid commitSha');

  const startedAt = Date.now();
  const remote = await runRemoteDeploy(manifest.imageReference);
  const readiness = await waitForStaging();

  const result = {
    ok: true,
    version,
    commitSha: manifest.commitSha,
    imageReference: manifest.imageReference,
    imageDigest: manifest.imageDigest,
    awsRegion: region,
    ec2InstanceId: instanceId,
    appDir,
    ssmCommandId: remote.commandId,
    stagingBaseUrl: stagingBase,
    readiness,
    elapsedMs: Date.now() - startedAt,
  };
  if (process.env.EC2_DEPLOY_REPORT_PATH) {
    const reportPath = path.resolve(process.env.EC2_DEPLOY_REPORT_PATH);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(result, null, 2)}\n`);
  }
  console.log(JSON.stringify(result, null, 2));
};

run().catch((error) => {
  console.error(`EC2 staging deployment failed: ${error.message}`);
  process.exit(1);
});
