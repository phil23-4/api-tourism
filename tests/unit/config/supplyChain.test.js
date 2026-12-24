/* eslint-disable security/detect-non-literal-fs-filename, no-restricted-syntax */
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const repoRoot = path.resolve(__dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const load = (file) => YAML.parse(read(file));
const workflowFiles = fs
  .readdirSync(path.join(repoRoot, '.github/workflows'))
  .filter((file) => file.endsWith('.yml'))
  .map((file) => `.github/workflows/${file}`);

const collectUses = (value, found = []) => {
  if (Array.isArray(value)) value.forEach((entry) => collectUses(entry, found));
  else if (value && typeof value === 'object') {
    if (typeof value.uses === 'string') found.push(value.uses);
    Object.values(value).forEach((entry) => collectUses(entry, found));
  }
  return found;
};

describe('OPS-5 supply-chain and deployment hardening', () => {
  test('every GitHub Action is pinned to a full reviewed commit SHA', () => {
    const uses = workflowFiles.flatMap((file) => collectUses(load(file)));
    expect(uses.length).toBeGreaterThanOrEqual(10);
    for (const reference of uses) {
      expect(reference).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/);
    }
    workflowFiles
      .filter((file) => read(file).includes('uses:'))
      .forEach((file) => expect(read(file)).toMatch(/@[0-9a-f]{40} # v/));
  });

  test('Dependabot includes Docker plus npm and GitHub Actions ecosystems', () => {
    const dependabot = load('.github/dependabot.yml');
    const ecosystems = dependabot.updates.map((entry) => entry['package-ecosystem']);
    expect(ecosystems).toEqual(expect.arrayContaining(['npm', 'github-actions', 'docker']));
    expect(dependabot.updates.find((entry) => entry['package-ecosystem'] === 'docker')).toMatchObject({
      directory: '/',
      schedule: { interval: 'weekly' },
    });
  });

  test('Container Security runs on a daily schedule and still scans for critical CVEs', () => {
    const security = load('.github/workflows/security.yml');
    expect(security.on.schedule[0].cron).toBe('17 3 * * *');
    expect(security.on.workflow_dispatch).toBeDefined();
    const raw = read('.github/workflows/security.yml');
    expect(raw).toContain('aquasecurity/trivy-action@a9c7b0f06e461e9d4b4d1711f154ee024b8d7ab8');
    expect(raw).toContain('severity: CRITICAL');
    expect(raw).toContain('docker-compose.smoke.yml');
  });

  test('release evidence re-scans the digest for newly disclosed critical CVEs before promotion', () => {
    const release = load('.github/workflows/release.yml');
    const { steps } = release.jobs.prepare;
    const rescan = steps.find((step) => /Re-scan the candidate digest/.test(step.name || ''));
    expect(rescan).toBeDefined();
    expect(rescan.with['image-ref']).toContain('steps.evidence.outputs.image_reference');
    expect(rescan.with['exit-code']).toBe('1');
    expect(rescan.with.severity).toBe('CRITICAL');
    expect(read('.github/workflows/release.yml')).toContain('code-scanning/analyses');
    expect(read('.github/workflows/release.yml')).toContain('deployment: {workflow: "deploy.yml"');
    expect(read('.github/workflows/release.yml')).toContain('rollback:');
  });

  test('deploy workflow consumes a published immutable release and records rollback', () => {
    const deploy = load('.github/workflows/deploy.yml');
    expect(deploy.on.workflow_dispatch.inputs.version.required).toBe(true);
    expect(deploy.jobs.deploy.environment.name).toBe('production');
    const raw = read('.github/workflows/deploy.yml');
    expect(raw).toContain('gh release download "$VERSION"');
    expect(raw).toContain('docker buildx imagetools inspect');
    expect(raw).toContain('PRODUCTION_DEPLOY_WEBHOOK_URL');
    expect(raw).toContain('PRODUCTION_BASE_URL');
    expect(raw).toContain('"$BASE/ready"');
    expect(raw).toContain('rollback-from-');
    expect(raw).toContain('reason=deploy-');
  });

  test('branch ruleset requires test, container security, and both CodeQL language checks', () => {
    const ruleset = JSON.parse(read('deploy/github-ruleset-main.example.json'));
    expect(ruleset.enforcement).toBe('active');
    expect(ruleset.conditions.ref_name.include).toContain('~DEFAULT_BRANCH');
    expect(ruleset.bypass_actors).toEqual([]);
    const checkRule = ruleset.rules.find((rule) => rule.type === 'required_status_checks');
    expect(checkRule.parameters.strict_required_status_checks_policy).toBe(true);
    const contexts = checkRule.parameters.required_status_checks.map((check) => check.context);
    expect(contexts).toEqual(
      expect.arrayContaining(['test', 'build-scan', 'Analyze (actions)', 'Analyze (javascript-typescript)'])
    );
    expect(read('scripts/apply-github-ruleset.sh')).toContain('github-ruleset-main.example.json');
    expect(read('scripts/apply-github-ruleset.sh')).toContain('rulesets');
  });
});
