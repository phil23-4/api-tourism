/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const repoRoot = path.resolve(__dirname, '../../..');

const STUB_SOURCE = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const stateDir = process.env.STUB_STATE_DIR;
const read = (name, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(stateDir, name), 'utf8'));
  } catch (error) {
    return fallback;
  }
};
const write = (name, value) => fs.writeFileSync(path.join(stateDir, name), JSON.stringify(value));
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const send = (payload) => process.stdout.write(JSON.stringify(payload));
const group = args[0];
const command = args[1];

if (group === 'ecs' && command === 'describe-task-definition') {
  const family = flag('--task-definition');
  const revisions = read('revisions.json', {});
  const revision = revisions[family] || 1;
  send({
    taskDefinition: {
      family,
      revision,
      taskDefinitionArn: 'arn:aws:ecs:us-east-1:000000000000:task-definition/' + family + ':' + revision,
      status: 'ACTIVE',
      requiresAttributes: [],
      compatibilities: ['FARGATE'],
      registeredAt: '2020-01-01T00:00:00Z',
      registeredBy: 'stub',
      networkMode: 'awsvpc',
      requiresCompatibilities: ['FARGATE'],
      cpu: '256',
      memory: '512',
      containerDefinitions: [{ name: 'api', image: 'ghcr.io/phil23-4/api-tourism:old', essential: true }],
    },
  });
} else if (group === 'ecs' && command === 'register-task-definition') {
  const input = JSON.parse(flag('--cli-input-json'));
  const revisions = read('revisions.json', {});
  const revision = (revisions[input.family] || 1) + 1;
  revisions[input.family] = revision;
  write('revisions.json', revisions);
  send({
    taskDefinition: Object.assign({}, input, {
      revision,
      taskDefinitionArn: 'arn:aws:ecs:us-east-1:000000000000:task-definition/' + input.family + ':' + revision,
    }),
  });
} else if (group === 'ecs' && command === 'update-service') {
  write('service-arn.json', { arn: flag('--task-definition') });
  send({ service: { serviceName: flag('--service'), taskDefinition: flag('--task-definition') } });
} else if (group === 'ecs' && command === 'describe-services') {
  const name = flag('--services');
  const calls = read('describe-calls.json', {})[name] || 0;
  const counts = read('describe-calls.json', {});
  counts[name] = calls + 1;
  write('describe-calls.json', counts);
  const arn = read('service-arn.json', { arn: 'arn:aws:ecs:us-east-1:000000000000:task-definition/unknown:1' }).arn;
  send({
    services: [
      {
        serviceName: name,
        desiredCount: 2,
        runningCount: 2,
        taskDefinition: arn,
        deployments: [{ status: 'PRIMARY', rolloutState: calls > 0 ? 'COMPLETED' : 'IN_PROGRESS' }],
      },
    ],
  });
} else {
  process.stderr.write('unsupported aws command: ' + args.join(' ') + '\\n');
  process.exit(2);
}
`;

const runDeploy = (env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/ecs-staging-deploy.js'], { cwd: repoRoot, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });

describe('ECS staging deploy helper', () => {
  let server;
  let directory;
  let awsCliPath;
  let stagingBase;
  let manifest;

  beforeAll(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ecs-staging-deploy-'));
    manifest = {
      version: 'v1.0.0-rc.1',
      commitSha: 'b'.repeat(40),
      imageReference: `ghcr.io/phil23-4/api-tourism@sha256:${'a'.repeat(64)}`,
      imageDigest: `sha256:${'a'.repeat(64)}`,
    };
    fs.writeFileSync(path.join(directory, 'release-manifest.json'), JSON.stringify(manifest));

    awsCliPath = path.join(directory, 'aws');
    fs.writeFileSync(awsCliPath, STUB_SOURCE);
    fs.chmodSync(awsCliPath, 0o755);

    server = http.createServer((req, res) => {
      const send = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (req.method === 'GET' && req.url === '/health') return send(200, { status: 'ok' });
      if (req.method === 'GET' && req.url === '/ready') return send(200, { status: 'ok', database: 'connected' });
      return send(404, { message: 'not found' });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    stagingBase = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    fs.writeFileSync(path.join(directory, 'revisions.json'), '{}');
    fs.writeFileSync(path.join(directory, 'describe-calls.json'), '{}');
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const baseEnv = () => ({
    PATH: process.env.PATH,
    AWS_REGION: 'us-east-1',
    AWS_CLI: awsCliPath,
    STUB_STATE_DIR: directory,
    ECS_CLUSTER: 'staging-cluster',
    ECS_SERVICE: 'svc-test',
    ECS_TASK_DEFINITION: 'api-td',
    ECS_CONTAINER_NAME: 'api',
    STAGING_BASE_URL: stagingBase,
    ECS_ALLOW_LOCAL_BASE_URL: 'true',
    RELEASE_MANIFEST: path.join(directory, 'release-manifest.json'),
    RELEASE_VERSION: manifest.version,
    ECS_DEPLOY_POLL_MS: '1',
    ECS_DEPLOY_TIMEOUT_MS: '5000',
  });

  test('registers digest-pinned task definitions and waits for service stability', async () => {
    const reportPath = path.join(directory, 'deploy-report.json');
    const result = await runDeploy({
      ...baseEnv(),
      ECS_WORKER_TASK_DEFINITION: 'worker-td',
      ECS_DEPLOY_REPORT_PATH: reportPath,
    });
    expect(result.status).toBe(0);
    const revisions = JSON.parse(fs.readFileSync(path.join(directory, 'revisions.json'), 'utf8'));
    expect(revisions).toMatchObject({ 'api-td': 2, 'worker-td': 2 });
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    expect(report).toMatchObject({
      ok: true,
      version: manifest.version,
      imageReference: manifest.imageReference,
      imageDigest: manifest.imageDigest,
      ecsCluster: 'staging-cluster',
      ecsService: 'svc-test',
      ecsTaskDefinition: 'arn:aws:ecs:us-east-1:000000000000:task-definition/api-td:2',
      ecsWorkerTaskDefinition: 'arn:aws:ecs:us-east-1:000000000000:task-definition/worker-td:2',
      readiness: { health: 'ok', ready: 'ok', database: 'connected' },
    });
  });

  test('fails closed when the release manifest has an invalid digest', async () => {
    const invalidManifestPath = path.join(directory, 'invalid-manifest.json');
    fs.writeFileSync(invalidManifestPath, JSON.stringify({ ...manifest, imageDigest: 'not-a-digest' }));
    const result = await runDeploy({ ...baseEnv(), RELEASE_MANIFEST: invalidManifestPath });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('invalid digest');
    expect(fs.readFileSync(path.join(directory, 'revisions.json'), 'utf8')).toBe('{}');
  });
});
