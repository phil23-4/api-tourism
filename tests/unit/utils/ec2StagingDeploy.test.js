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

if (group === 'ssm' && command === 'send-command') {
  const input = JSON.parse(flag('--cli-input-json'));
  write('send-command.json', input);
  send({ Command: { CommandId: 'cmd-0001', Status: 'Pending' } });
} else if (group === 'ssm' && command === 'get-command-invocation') {
  const calls = read('invocation-calls.json', 0) + 1;
  write('invocation-calls.json', calls);
  if (calls <= 1) {
    send({ Status: 'InProgress' });
  } else {
    send({ Status: 'Success', ResponseCode: 0, StandardOutputContent: 'deployed' });
  }
} else {
  process.stderr.write('unsupported aws command: ' + args.join(' ') + '\\n');
  process.exit(2);
}
`;

const runDeploy = (env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/ec2-staging-deploy.js'], { cwd: repoRoot, env });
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

describe('EC2 staging deploy helper', () => {
  let server;
  let directory;
  let awsCliPath;
  let stagingBase;
  let manifest;

  beforeAll(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ec2-staging-deploy-'));
    manifest = {
      version: 'v1.0.0-rc.1',
      commitSha: 'c'.repeat(40),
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
    fs.writeFileSync(path.join(directory, 'invocation-calls.json'), '0');
    fs.rmSync(path.join(directory, 'send-command.json'), { force: true });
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
    EC2_INSTANCE_ID: 'i-0123456789abcdef0',
    EC2_APP_DIR: '/opt/zim-tourism',
    STAGING_BASE_URL: stagingBase,
    EC2_ALLOW_LOCAL_BASE_URL: 'true',
    RELEASE_MANIFEST: path.join(directory, 'release-manifest.json'),
    RELEASE_VERSION: manifest.version,
    EC2_DEPLOY_POLL_MS: '1',
    EC2_DEPLOY_TIMEOUT_MS: '5000',
  });

  test('dispatches an SSM pull/up command pinned to the released digest and verifies readiness', async () => {
    const reportPath = path.join(directory, 'deploy-report.json');
    const result = await runDeploy({ ...baseEnv(), EC2_DEPLOY_REPORT_PATH: reportPath });
    expect(result.status).toBe(0);
    const sent = JSON.parse(fs.readFileSync(path.join(directory, 'send-command.json'), 'utf8'));
    const script = sent.Parameters.commands[0];
    expect(sent.InstanceIds).toEqual(['i-0123456789abcdef0']);
    expect(script).toContain(`export IMAGE_REF='${manifest.imageReference}'`);
    expect(script).toContain('up -d --no-build --remove-orphans');
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    expect(report).toMatchObject({
      ok: true,
      version: manifest.version,
      imageReference: manifest.imageReference,
      imageDigest: manifest.imageDigest,
      ec2InstanceId: 'i-0123456789abcdef0',
      ssmCommandId: 'cmd-0001',
      readiness: { health: 'ok', ready: 'ok', database: 'connected' },
    });
  });

  test('fails closed when the release manifest image is not digest-pinned', async () => {
    const invalidManifestPath = path.join(directory, 'invalid-manifest.json');
    fs.writeFileSync(
      invalidManifestPath,
      JSON.stringify({ ...manifest, imageReference: 'ghcr.io/phil23-4/api-tourism:latest' })
    );
    const result = await runDeploy({ ...baseEnv(), RELEASE_MANIFEST: invalidManifestPath });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('does not match imageDigest');
    expect(fs.existsSync(path.join(directory, 'send-command.json'))).toBe(false);
  });
});
