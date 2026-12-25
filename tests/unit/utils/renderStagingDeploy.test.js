/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const repoRoot = path.resolve(__dirname, '../../..');

const runDeploy = (env) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/render-staging-deploy.js'], { cwd: repoRoot, env });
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

describe('Render staging deploy helper', () => {
  let server;
  let directory;
  let stagingBase;
  let manifest;
  let requestedDeployBody;
  let polls;

  beforeAll(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'render-staging-deploy-'));
    manifest = {
      version: 'v1.0.0-rc.1',
      commitSha: 'b'.repeat(40),
      imageReference: `ghcr.io/phil23-4/api-tourism@sha256:${'a'.repeat(64)}`,
      imageDigest: `sha256:${'a'.repeat(64)}`,
    };
    fs.writeFileSync(path.join(directory, 'release-manifest.json'), JSON.stringify(manifest));

    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const send = (status, payload) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
        };
        if (req.method === 'POST' && req.url === '/v1/services/srv-test/deploys') {
          requestedDeployBody = JSON.parse(body);
          return send(202, { id: 'dep-test', status: 'created' });
        }
        if (req.method === 'GET' && req.url === '/v1/services/srv-test/deploys/dep-test') {
          polls += 1;
          return send(200, {
            id: 'dep-test',
            status: polls > 1 ? 'live' : 'update_in_progress',
            image: { ref: manifest.imageReference, sha: manifest.imageDigest.replace(/^sha256:/, '') },
          });
        }
        if (req.method === 'GET' && req.url === '/health') return send(200, { status: 'ok' });
        if (req.method === 'GET' && req.url === '/ready') return send(200, { status: 'ok', database: 'connected' });
        return send(404, { message: 'not found' });
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    stagingBase = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    requestedDeployBody = null;
    polls = 0;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('deploys the release imageReference by Render API and waits for live/ready', async () => {
    const reportPath = path.join(directory, 'deploy-report.json');
    const result = await runDeploy({
      PATH: process.env.PATH,
      RENDER_API_KEY: 'test-key',
      RENDER_SERVICE_ID: 'srv-test',
      STAGING_BASE_URL: stagingBase,
      RENDER_API_BASE_URL: `${stagingBase}/v1`,
      RENDER_ALLOW_LOCAL_API: 'true',
      RENDER_ALLOW_LOCAL_BASE_URL: 'true',
      RELEASE_MANIFEST: path.join(directory, 'release-manifest.json'),
      RELEASE_VERSION: manifest.version,
      RENDER_DEPLOY_POLL_MS: '1',
      RENDER_DEPLOY_TIMEOUT_MS: '5000',
      RENDER_DEPLOY_REPORT_PATH: reportPath,
    });
    expect(result.status).toBe(0);
    expect(requestedDeployBody).toEqual({ imageUrl: manifest.imageReference });
    expect(polls).toBeGreaterThanOrEqual(2);
    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    expect(report).toMatchObject({
      ok: true,
      version: manifest.version,
      imageReference: manifest.imageReference,
      renderDeployId: 'dep-test',
      renderDeployStatus: 'live',
      readiness: { health: 'ok', ready: 'ok', database: 'connected' },
    });
  });

  test('fails closed when the release manifest has an invalid digest', async () => {
    const invalidManifestPath = path.join(directory, 'invalid-manifest.json');
    fs.writeFileSync(invalidManifestPath, JSON.stringify({ ...manifest, imageDigest: 'not-a-digest' }));
    const result = await runDeploy({
      PATH: process.env.PATH,
      RENDER_API_KEY: 'test-key',
      RENDER_SERVICE_ID: 'srv-test',
      STAGING_BASE_URL: stagingBase,
      RENDER_API_BASE_URL: `${stagingBase}/v1`,
      RENDER_ALLOW_LOCAL_API: 'true',
      RENDER_ALLOW_LOCAL_BASE_URL: 'true',
      RELEASE_MANIFEST: invalidManifestPath,
      RELEASE_VERSION: manifest.version,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('invalid digest');
    expect(requestedDeployBody).toBeNull();
  });
});
