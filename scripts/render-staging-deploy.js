/* eslint-disable no-console, no-restricted-syntax, no-await-in-loop, security/detect-non-literal-fs-filename */
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');

const apiBase = (process.env.RENDER_API_BASE_URL || 'https://api.render.com/v1').replace(/\/+$/, '');
const apiKey = process.env.RENDER_API_KEY;
const serviceId = process.env.RENDER_SERVICE_ID;
const stagingBase = (process.env.STAGING_BASE_URL || '').replace(/\/+$/, '');
const manifestPath = process.env.RELEASE_MANIFEST;
const version = process.env.RELEASE_VERSION;
const pollIntervalMs = Number(process.env.RENDER_DEPLOY_POLL_MS || 10000);
const timeoutMs = Number(process.env.RENDER_DEPLOY_TIMEOUT_MS || 900000);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const request = (urlString, { method = 'GET', headers = {}, body = null } = {}) =>
  new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(
      url,
      { method, headers: { Accept: 'application/json', ...headers }, timeout: 30000 },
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
    if (body !== null) req.write(JSON.stringify(body));
    req.end();
  });

const render = async (pathname, { method = 'GET', body = null } = {}) => {
  const response = await request(`${apiBase}${pathname}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body,
  });
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(
      `Render API ${method} ${pathname} returned ${response.statusCode}: ${(response.text || '').slice(0, 500)}`
    );
  }
  return response.body;
};

const digestHex = (digest) => String(digest || '').replace(/^sha256:/, '');

const verifyImage = (deploy, imageReference, imageDigest) => {
  const image = deploy.image || {};
  const expectedDigest = digestHex(imageDigest);
  const resolvedDigest = digestHex(image.sha);
  if (image.ref !== imageReference && resolvedDigest !== expectedDigest) {
    throw new Error(
      `Render deploy image does not match the released digest (ref=${image.ref || 'missing'}, sha=${image.sha || 'missing'})`
    );
  }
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
  if (!apiKey) throw new Error('RENDER_API_KEY is required');
  if (!serviceId) throw new Error('RENDER_SERVICE_ID is required');
  if (!stagingBase) throw new Error('STAGING_BASE_URL is required');
  if (!manifestPath) throw new Error('RELEASE_MANIFEST is required');
  if (!version) throw new Error('RELEASE_VERSION is required');
  if (!apiBase.startsWith('https://') && process.env.RENDER_ALLOW_LOCAL_API !== 'true') {
    throw new Error('RENDER_API_BASE_URL must use HTTPS');
  }
  if (!stagingBase.startsWith('https://') && process.env.RENDER_ALLOW_LOCAL_BASE_URL !== 'true') {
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
  const deploy = await render(`/services/${encodeURIComponent(serviceId)}/deploys`, {
    method: 'POST',
    body: { imageUrl: manifest.imageReference },
  });
  const deployId = deploy && (deploy.id || (deploy.deploy && deploy.deploy.id));
  if (!deployId) throw new Error('Render API did not return a deploy id');
  console.log(`Triggered Render staging deploy ${deployId} for ${version} (${manifest.imageDigest})`);

  let latest = deploy;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    latest = await render(`/services/${encodeURIComponent(serviceId)}/deploys/${encodeURIComponent(deployId)}`);
    console.log(`Render deploy ${deployId} status=${latest.status}`);
    if (latest.status === 'live') break;
    if (['build_failed', 'update_failed', 'canceled', 'pre_deploy_failed', 'deactivated'].includes(latest.status)) {
      throw new Error(`Render deploy ${deployId} ended in ${latest.status}`);
    }
    await sleep(pollIntervalMs);
  }
  if (latest.status !== 'live') throw new Error(`Render deploy ${deployId} did not reach live within ${timeoutMs}ms`);

  verifyImage(latest, manifest.imageReference, manifest.imageDigest);
  const readiness = await waitForStaging();
  const result = {
    ok: true,
    version,
    commitSha: manifest.commitSha,
    imageReference: manifest.imageReference,
    imageDigest: manifest.imageDigest,
    renderServiceId: serviceId,
    renderDeployId: deployId,
    renderDeployStatus: latest.status,
    stagingBaseUrl: stagingBase,
    readiness,
    elapsedMs: Date.now() - startedAt,
  };
  if (process.env.RENDER_DEPLOY_REPORT_PATH) {
    const reportPath = path.resolve(process.env.RENDER_DEPLOY_REPORT_PATH);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${JSON.stringify(result, null, 2)}\n`);
  }
  console.log(JSON.stringify(result, null, 2));
};

run().catch((error) => {
  console.error(`Render staging deployment failed: ${error.message}`);
  process.exit(1);
});
