/* eslint-disable no-console, no-restricted-syntax, security/detect-non-literal-fs-filename */
const fs = require('fs');
const path = require('path');

const matrixPath = path.resolve(
  process.env.VAL1_MATRIX || path.join(__dirname, '../deploy/val1-staging-matrix.example.json')
);
const matrix = JSON.parse(fs.readFileSync(matrixPath, 'utf8'));
const requiredIds = matrix.groups.flatMap((group) => group.checks.map((check) => check.id));
const usage = 'Usage: node scripts/val1-staging-evidence.js --template | --validate <evidence.json>';

const args = process.argv.slice(2);
if (args.includes('--template')) {
  const template = {
    schemaVersion: 1,
    phase: 'VAL-1',
    environment: 'staging',
    release: '',
    commitSha: '',
    baseUrl: '',
    operator: '',
    startedAt: '',
    completedAt: '',
    proxyAndNetworkVerified: false,
    providerCredentialsMode: 'test-mode',
    providerNotes: '',
    checks: requiredIds.map((id) => ({ id, status: 'pending', observedAt: null, evidence: [] })),
  };
  console.log(JSON.stringify(template, null, 2));
  process.exit(0);
}

if (args[0] !== '--validate' || !args[1]) {
  console.error(usage);
  process.exit(2);
}

const evidencePath = path.resolve(args[1]);
const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
const ids = evidence.checks.map((check) => check.id);
const unknown = ids.filter((id) => !requiredIds.includes(id));
const missing = requiredIds.filter((id) => !ids.includes(id));
const duplicate = ids.filter((id, index) => ids.indexOf(id) !== index);
if (unknown.length || missing.length || duplicate.length) {
  console.error(JSON.stringify({ ok: false, missing, unknown, duplicate }, null, 2));
  process.exit(1);
}

const metadataMissing = ['environment', 'release', 'commitSha', 'baseUrl', 'operator', 'startedAt', 'completedAt'].filter(
  (field) => !evidence[field]
);
const environmentFailures = [];
if (evidence.environment !== 'staging') environmentFailures.push('environment must be staging');
if (!/^https:\/\//.test(evidence.baseUrl || '')) environmentFailures.push('baseUrl must be HTTPS');
if (!/^[0-9a-f]{40}$/.test(evidence.commitSha || ''))
  environmentFailures.push('commitSha must be the 40-char release commit');
if (evidence.providerCredentialsMode !== 'test-mode') environmentFailures.push('providerCredentialsMode must be test-mode');
if (evidence.proxyAndNetworkVerified !== true) environmentFailures.push('proxyAndNetworkVerified must be true');

const validStatuses = new Set(['pending', 'passed', 'failed', 'blocked']);
const invalid = evidence.checks.filter((check) => !validStatuses.has(check.status));
const incomplete = evidence.checks.filter(
  (check) => check.status !== 'passed' || !Array.isArray(check.evidence) || !check.evidence.length || !check.observedAt
);
const summary = evidence.checks.reduce((acc, check) => ({ ...acc, [check.status]: (acc[check.status] || 0) + 1 }), {});
const result = {
  ok: !metadataMissing.length && !environmentFailures.length && !invalid.length && !incomplete.length,
  phase: 'VAL-1',
  totalChecks: requiredIds.length,
  summary,
  metadataMissing,
  environmentFailures,
  invalidStatuses: invalid.map((check) => check.id),
  incompleteChecks: incomplete.map((check) => check.id),
};
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);
