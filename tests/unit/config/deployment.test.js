/* eslint-disable security/detect-non-literal-fs-filename */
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

describe('deployment manifests', () => {
  test('the base Compose file runs an immutable app image', () => {
    expect(base.version).toBeUndefined();
    expect(base.services['node-app'].volumes).toBeUndefined();
    expect(base.services['node-app'].image).toBe('zim-tourism-app');
    expect(base.services['node-app'].build.target).toBe('runtime');
    expect(base.services['node-app'].depends_on.mongodb.condition).toBe('service_healthy');
  });

  test('MongoDB is a single-node MongoDB 7 replica set', () => {
    expect(base.services.mongodb.image).toBe('mongo:7');
    expect(base.services.mongodb.command).toEqual(expect.arrayContaining(['--replSet', 'rs0', '--bind_ip_all']));
    expect(base.services.mongodb.ports).toBeUndefined();
    expect(base.services.mongodb.healthcheck.test.join(' ')).toContain('rs.initiate');
    expect(base.services.mongodb.healthcheck.test.join(' ')).toContain('isWritablePrimary');
    expect(base.services['node-app'].environment.MONGODB_URL).toContain('zim_tourism');
    expect(base.services['node-app'].environment.MONGODB_URL).toContain('replicaSet=rs0');
  });

  test('development mounts source and exposes MongoDB', () => {
    expect(dev.services['node-app'].volumes).toEqual(
      expect.arrayContaining(['.:/usr/src/zim-tourism-app', '/usr/src/zim-tourism-app/node_modules'])
    );
    expect(dev.services.mongodb.ports).toBeDefined();
    expect(dev.services['node-app'].environment.NODE_ENV).toBe('development');
    expect(dev.services['node-app'].build.target).toBe('build');
  });

  test('production runs the image without a source mount', () => {
    expect(prod.services['node-app'].command).toBe('node src/index.js');
    expect(prod.services['node-app'].environment.NODE_ENV).toBe('production');
    expect(prod.services['node-app'].volumes).toBeUndefined();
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

  test('CI uses an initialised MongoDB replica set for transaction tests', () => {
    const workflow = load('.github/workflows/ci.yml');
    const job = workflow.jobs.test;
    const startMongo = job.steps.find((step) => step.name === 'Start MongoDB replica set');

    expect(startMongo).toBeDefined();
    expect(startMongo.run).toContain('mongo:7 --replSet rs0 --bind_ip_all');
    expect(startMongo.run).toContain('rs.initiate');
    expect(startMongo.run).toContain('isWritablePrimary');
    expect(job.env.MONGODB_URL).toContain('replicaSet=rs0');
    expect(job.env.MONGODB_TEST_URL).toContain('replicaSet=rs0');
  });

  test('the image runs as the non-root node user', () => {
    const dockerfile = read('Dockerfile');
    expect(dockerfile).toContain('FROM base AS build');
    expect(dockerfile).toContain('FROM base AS production-deps');
    expect(dockerfile).toContain('FROM node:26-alpine AS runtime');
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
    expect(scripts['docker:prod']).toMatch(/^docker compose /);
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

  test('a container scan and SBOM workflow exists', () => {
    const workflow = load('.github/workflows/security.yml');
    const { steps } = workflow.jobs['build-scan'];
    expect(steps.some((step) => String(step.uses || '').includes('aquasecurity/trivy-action'))).toBe(true);
    expect(steps.some((step) => step.name === 'Upload SBOM')).toBe(true);
    expect(read('.github/workflows/security.yml')).toContain('cyclonedx');
    expect(read('.github/workflows/security.yml')).toContain('severity: CRITICAL');
    expect(read('.github/workflows/security.yml')).toContain('severity: HIGH');
  });
});
