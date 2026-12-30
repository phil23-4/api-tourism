/* eslint-disable no-console, security/detect-child-process, security/detect-non-literal-fs-filename */
// eslint-disable-next-line security/detect-child-process
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const allowlistPath = path.join(__dirname, 'audit-allowlist.json');
const today = new Date().toISOString().slice(0, 10);

const readAllowlist = () => {
  if (!fs.existsSync(allowlistPath)) return [];
  return JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
};

const result = spawnSync('yarn', ['--ignore-engines', 'audit', '--groups', 'dependencies', '--level', 'high', '--json'], {
  cwd: repoRoot,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});

if (result.error) {
  console.error(`Unable to run yarn audit: ${result.error.message}`);
  process.exit(2);
}

const events = (result.stdout || '')
  .split('\n')
  .filter((line) => line.trim())
  .map((line) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      return null;
    }
  })
  .filter(Boolean);
const auditSummary = events.find((event) => event.type === 'auditSummary');
const severityCounts =
  auditSummary && auditSummary.data && auditSummary.data.vulnerabilities ? auditSummary.data.vulnerabilities : null;
const blockingFromSummary = severityCounts ? (severityCounts.high || 0) + (severityCounts.critical || 0) : null;
const advisories = [
  ...new Map(
    events
      .filter((event) => event.type === 'auditAdvisory')
      .map((event) => event.data.advisory)
      .filter((advisory) => ['critical', 'high'].includes(advisory.severity))
      .map((advisory) => [advisory.github_advisory_id || `${advisory.module_name}:${advisory.title}`, advisory])
  ).values(),
];

if (advisories.length === 0) {
  if (blockingFromSummary === null && result.status !== 0) {
    console.error('yarn audit failed without returning advisories:');
    console.error((result.stderr || '').trim());
    process.exit(2);
  }
  if (blockingFromSummary > 0) {
    console.error('yarn audit reported critical/high advisories without advisory details:');
    console.error((result.stderr || '').trim());
    process.exit(2);
  }
  if (result.status !== 0) {
    console.log(
      `yarn audit exited ${result.status} with no critical/high advisories (summary: ${JSON.stringify(severityCounts)}).`
    );
  }
  console.log('No production critical/high advisories.');
  process.exit(0);
}

const allowlist = readAllowlist();
const results = advisories.map((advisory) => {
  const entry = allowlist.find(
    (candidate) => candidate.module === advisory.module_name && candidate.title === advisory.title
  );
  const validEntry =
    entry && entry.owner && entry.reason && /^\d{4}-\d{2}-\d{2}$/.test(entry.expires || '') && entry.expires >= today;
  return { advisory, entry, validEntry };
});

const allowed = results.filter((item) => item.validEntry);
const unallowlisted = results.filter((item) => !item.validEntry);

allowed.forEach(({ advisory, entry }) => {
  console.log(`ALLOWED ${advisory.severity} ${advisory.module_name}: ${advisory.title} (expires ${entry.expires})`);
});

if (unallowlisted.length > 0) {
  console.error(`\n${unallowlisted.length} unallowlisted production critical/high advisor(s):`);
  unallowlisted.forEach(({ advisory, entry }) => {
    if (entry) {
      console.error(
        `Invalid or expired allowlist entry for ${advisory.module_name}: ${advisory.title} (expires ${entry.expires})`
      );
    }
    console.error(
      `- [${advisory.severity}] ${advisory.module_name} (${advisory.vulnerable_versions} -> ${advisory.patched_versions}): ${advisory.title}`
    );
    (advisory.findings || []).forEach((finding) => {
      console.error(`    ${finding.paths.join(' > ')}`);
    });
    console.error(`    ${advisory.url}`);
  });
  process.exit(1);
}

console.log(`\nAll ${advisories.length} production critical/high advisories are allowlisted.`);
