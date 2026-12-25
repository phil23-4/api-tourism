/* eslint-disable security/detect-non-literal-fs-filename, no-restricted-syntax */
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '../../..');
const matrix = JSON.parse(fs.readFileSync(path.join(repoRoot, 'deploy/val1-staging-matrix.example.json'), 'utf8'));
const probe = JSON.parse(fs.readFileSync(path.join(repoRoot, 'docs/val1-local-probe-result.json'), 'utf8'));

describe('VAL-1 staging acceptance matrix', () => {
  test('covers all six VAL-1 domains and every requirement exactly once', () => {
    expect(matrix.phase).toBe('VAL-1');
    expect(matrix.groups.map((group) => group.id)).toEqual(['auth', 'data', 'stripe', 'paynow', 'messaging', 'operations']);
    const ids = matrix.groups.flatMap((group) => group.checks.map((check) => check.id));
    expect(ids).toHaveLength(34);
    expect(new Set(ids).size).toBe(ids.length);
    for (const group of matrix.groups) {
      expect(group.checks.length).toBeGreaterThanOrEqual(4);
      expect(group.localSuites.length).toBeGreaterThanOrEqual(1);
    }
    expect(matrix.status).toBe('staging-evidence-pending');
    expect(matrix.note).toContain('real staging run must attach evidence');
  });

  test('links every local test suite and evidence file referenced by the matrix', () => {
    const references = new Set([
      ...matrix.groups.flatMap((group) => group.localSuites),
      ...matrix.groups.flatMap((group) => group.checks.flatMap((check) => check.localSuites || [])),
    ]);
    for (const reference of references) {
      expect(fs.existsSync(path.join(repoRoot, reference))).toBe(true);
    }
  });

  test('has a live probe workflow and evidence validator guarded for staging', () => {
    const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/staging-validation.yml'), 'utf8');
    expect(workflow).toContain('environment: staging');
    expect(workflow).toContain('VAL1_REQUIRE_OPERATIONS');
    expect(workflow).toContain('VAL1_REPORT_PATH');
    expect(workflow).toContain('actions/upload-artifact@');
    const probeSource = fs.readFileSync(path.join(repoRoot, 'scripts/val1-staging-probe.js'), 'utf8');
    expect(probeSource).toContain('VAL1_ALLOW_LOCAL_REHEARSAL');
    expect(probeSource).toContain('Refusing VAL1_ENVIRONMENT=production');
    expect(probeSource).toContain('VAL1_ALERTMANAGER_URL');
    const evidenceSource = fs.readFileSync(path.join(repoRoot, 'scripts/val1-staging-evidence.js'), 'utf8');
    expect(evidenceSource).toContain('providerCredentialsMode must be test-mode');
    expect(evidenceSource).toContain('proxyAndNetworkVerified must be true');
  });

  test('records only local synthetic probe evidence with honest skipped checks', () => {
    expect(probe.ok).toBe(true);
    expect(probe.environment).toBe('local-synthetic');
    expect(probe.kind).toContain('local-synthetic');
    expect(probe.note).toContain('not a real staging run');
    expect(probe.summary.passed).toBe(7);
    expect(probe.summary.skipped).toBe(2);
    expect(probe.checks.find((check) => check.id === 'operations.metrics').status).toBe('passed');
    const skipped = probe.checks.filter((check) => check.status === 'skipped').map((check) => check.id);
    expect(skipped).toEqual(expect.arrayContaining(['http.https_redirect', 'operations.alertmanager_visibility']));
  });
});
