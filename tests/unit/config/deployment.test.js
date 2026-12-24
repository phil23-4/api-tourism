/* eslint-disable security/detect-non-literal-fs-filename, no-restricted-syntax */
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const repoRoot = path.resolve(__dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const load = (file) => YAML.parse(read(file));

const base = load('docker-compose.yml');
const dev = load('docker-compose.dev.yml');
const prod = load('docker-compose.prod.yml');
const testCompose = load('docker-compose.test.yml');
const smoke = load('docker-compose.smoke.yml');

const DIGESTED_MONGO = /^mongo:7@sha256:[0-9a-f]{64}$/;
const DIGESTED_NODE = /^node:26-alpine@sha256:[0-9a-f]{64}$/;

describe('deployment manifests', () => {
  test('the base Compose file runs an immutable app image without a bundled database', () => {
    expect(base.version).toBeUndefined();
    expect(base.services['node-app'].volumes).toBeUndefined();
    expect(base.services['node-app'].image).toBe('zim-tourism-app');
    expect(base.services['node-app'].build.target).toBe('runtime');
    expect(base.services.mongodb).toBeUndefined();
    expect(base.services['node-app'].depends_on).toBeUndefined();
    expect(base.services['node-app'].env_file).toBeUndefined();
  });

  test('bundled MongoDB is a digest-pinned MongoDB 7 single-node replica set only in local/test files', () => {
    for (const compose of [dev, testCompose, smoke]) {
      expect(compose.services.mongodb.image).toMatch(DIGESTED_MONGO);
      expect(compose.services.mongodb.command).toEqual(expect.arrayContaining(['--replSet', 'rs0', '--bind_ip_all']));
      expect(compose.services.mongodb.healthcheck.test.join(' ')).toContain('rs.initiate');
      expect(compose.services.mongodb.healthcheck.test.join(' ')).toContain('isWritablePrimary');
    }
    expect(dev.services.mongodb.ports).toBeDefined();
    expect(testCompose.services.mongodb.ports).toBeUndefined();
    expect(smoke.services.mongodb.ports).toBeUndefined();
    expect(prod.services.mongodb).toBeUndefined();
    expect(read('docker-compose.prod.yml')).not.toContain('mongo:7@');
  });

  test('development mounts source and exposes only local MongoDB', () => {
    expect(dev.services['node-app'].volumes).toEqual(
      expect.arrayContaining(['.:/usr/src/zim-tourism-app', '/usr/src/zim-tourism-app/node_modules'])
    );
    expect(dev.services['node-app'].environment.NODE_ENV).toBe('development');
    expect(dev.services['node-app'].environment.MONGODB_URL).toContain('mongodb:27017/zim_tourism');
    expect(dev.services['node-app'].environment.MONGODB_URL).toContain('replicaSet=rs0');
    expect(dev.services['node-app'].build.target).toBe('build');
    expect(dev.services['node-app'].depends_on.mongodb.condition).toBe('service_healthy');
  });

  test('production requires an explicitly supplied managed MongoDB URL and no bundled DB', () => {
    const app = prod.services['node-app'];
    expect(app.command).toBe('node src/index.js');
    expect(app.environment.NODE_ENV).toBe('production');
    expect(app.environment.MONGODB_URL).toContain('${MONGODB_URL:?');
    expect(app.environment.JWT_SECRET).toContain('${JWT_SECRET:?');
    expect(app.environment.MFA_ENCRYPTION_KEY).toContain('${MFA_ENCRYPTION_KEY:?');
    expect(app.volumes).toBeUndefined();
    expect(app.depends_on).toBeUndefined();
    expect(prod.services.mongodb).toBeUndefined();
    expect(read('docker-compose.prod.yml')).not.toContain('- .env');
  });

  test('no production path both supplies a default Mongo URL and includes the database', () => {
    expect(prod.services['node-app'].environment.MONGODB_URL).not.toContain('mongodb:27017');
    expect(read('docker-compose.yml')).not.toContain('MONGODB_URL');
  });

  test('every Compose file drops container_name so replicas can be named by the platform', () => {
    for (const file of [
      'docker-compose.yml',
      'docker-compose.dev.yml',
      'docker-compose.test.yml',
      'docker-compose.prod.yml',
      'docker-compose.smoke.yml',
    ]) {
      expect(read(file)).not.toContain('container_name');
    }
  });

  test('the test overlay uses the test database and mounts only tests', () => {
    const app = testCompose.services['node-app'];
    expect(app.environment.NODE_ENV).toBe('test');
    expect(app.environment.MONGODB_TEST_URL).toContain('zim_tourism_test');
    expect(app.environment.MONGODB_TEST_URL).toContain('replicaSet=rs0');
    expect(app.restart).toBe('no');
    expect(app.healthcheck.disable).toBe(true);
    expect(app.build.target).toBe('build');
    expect(app.volumes).toEqual(expect.arrayContaining(['./tests:/usr/src/zim-tourism-app/tests:ro']));
  });

  test('CI uses a digest-pinned, initialised MongoDB replica set for transaction tests', () => {
    const workflow = load('.github/workflows/ci.yml');
    const job = workflow.jobs.test;
    const startMongo = job.steps.find((step) => step.name === 'Start MongoDB replica set');
    const mongoImage = startMongo.run.match(/mongo:7@sha256:[0-9a-f]{64}/);

    expect(startMongo).toBeDefined();
    expect(mongoImage).toBeTruthy();
    expect(startMongo.run).toContain('--replSet rs0 --bind_ip_all');
    expect(startMongo.run).toContain('rs.initiate');
    expect(startMongo.run).toContain('isWritablePrimary');
    expect(job.env.MONGODB_URL).toContain('replicaSet=rs0');
    expect(job.env.MONGODB_TEST_URL).toContain('replicaSet=rs0');
  });

  test('the image runs as the non-root node user and pins the Node base by digest', () => {
    const dockerfile = read('Dockerfile');
    const nodeFromLines = dockerfile.split('\n').filter((line) => line.startsWith('FROM node:'));
    expect(nodeFromLines).toHaveLength(2);
    expect(nodeFromLines.every((line) => DIGESTED_NODE.test(line.split(' AS ')[0].replace('FROM ', '')))).toBe(true);
    expect(dockerfile).toContain('FROM base AS build');
    expect(dockerfile).toContain('FROM base AS production-deps');
    expect(dockerfile).toContain('--production --ignore-scripts');
    expect(dockerfile).toContain('rm -rf /usr/local/lib/node_modules/npm');
    expect(dockerfile).toContain('USER node');
    expect(dockerfile).not.toContain('USER root');
    expect(dockerfile).toContain('COPY --chown=node:node');
    expect(dockerfile.indexOf('COPY --chown=node:node patches')).toBeLessThan(
      dockerfile.indexOf('RUN yarn install --frozen-lockfile')
    );
  });

  test('Docker scripts use Compose v2 and make the test run exit with Jest status', () => {
    const { scripts } = JSON.parse(read('package.json'));
    expect(scripts['docker:smoke']).toMatch(/^docker compose /);
    expect(scripts['docker:prod']).toBeUndefined();
    expect(scripts['docker:dev']).toMatch(/^docker compose /);
    expect(scripts['docker:test']).toContain('--abort-on-container-exit');
    expect(scripts['docker:test']).toContain('--exit-code-from node-app');
  });

  test('boilerplate deployment artifacts are gone', () => {
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.bin).toBeUndefined();
    expect(pkg.keywords).not.toContain('travis');
    expect(fs.existsSync(path.join(repoRoot, 'vercel.json'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, '.travis.yml'))).toBe(false);
  });

  test('a container scan and SBOM workflow exists and publishes only the scanned master artifact digest', () => {
    const raw = read('.github/workflows/security.yml');
    const workflow = load('.github/workflows/security.yml');
    const { steps } = workflow.jobs['build-scan'];
    expect(steps.some((step) => String(step.uses || '').includes('aquasecurity/trivy-action'))).toBe(true);
    expect(steps.some((step) => step.name === 'Upload SBOM')).toBe(true);
    expect(raw).toContain('cyclonedx');
    expect(raw).toContain('severity: CRITICAL');
    expect(raw).toContain('severity: HIGH');
    expect(raw).toMatch(/Publish scanned candidate image[\s\S]*docker push/);
    expect(raw).toMatch(/Upload release image evidence[\s\S]*image-digest/);
    expect(raw).toContain("github.event_name == 'push' && github.ref == 'refs/heads/master'");
    expect(raw).toContain('docker-compose.smoke.yml');
    expect(workflow.jobs['build-scan'].env.MONGODB_URL).toContain('mongodb:27017');
  });

  test('the release workflow promotes an already scanned digest and is gated by a reviewed environment', () => {
    const raw = read('.github/workflows/release.yml');
    const workflow = load('.github/workflows/release.yml');

    expect(workflow.on.workflow_dispatch.inputs.version.required).toBe(true);
    expect(workflow.jobs.prepare).toBeDefined();
    expect(workflow.jobs.promote.needs).toContain('prepare');
    expect(workflow.jobs.promote.environment.name).toBe('production');
    expect(workflow.jobs.promote.permissions.contents).toBe('write');
    expect(raw).toContain('gh run download "$SECURITY_RUN_ID" --name sbom');
    expect(raw).toContain('gh run download "$SECURITY_RUN_ID" --name image-digest');
    expect(raw).toContain('docker buildx imagetools create --tag');
    expect(raw).toContain('gh release create');
    expect(raw).toContain('release-artifacts/sbom.cdx.json');
    expect(raw).toContain('echo "commit_sha=$SHA" >> "$GITHUB_OUTPUT"');
    expect(raw).toContain('Analyze (javascript-typescript)');
    expect(raw).toContain('build-scan');
    expect(raw).not.toMatch(/docker build[^x]/);
  });

  test('the production topology ADR records the one supported path', () => {
    const adr = read('docs/adr/0001-production-topology.md');
    expect(adr).toMatch(/one supported production topology/i);
    expect(adr).toMatch(/managed MongoDB replica set/i);
    expect(adr).toMatch(/point-in-time recovery/i);
    expect(adr).toMatch(/at least three/i);
    expect(adr).toMatch(/authentication/i);
    expect(adr).toMatch(/TLS/i);
    expect(adr).toMatch(/local\/test-only/i);
    expect(adr).toMatch(/managed secret store/i);
    expect(adr).toMatch(/same scanned digest/i);
    expect(adr).toMatch(/PM2/);
  });
});
