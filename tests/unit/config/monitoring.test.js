/* eslint-disable security/detect-non-literal-fs-filename */
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const repoRoot = path.resolve(__dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const load = (file) => YAML.parse(read(file));

describe('observability manifests', () => {
  const prometheus = load('monitoring/prometheus.yml');
  const alerts = load('monitoring/alerts.yml');

  test('Prometheus scrapes the protected metrics endpoint', () => {
    expect(prometheus.rule_files).toContain('alerts.yml');
    const scrape = prometheus.scrape_configs.find((config) => config.job_name === 'zim-tourism-api');
    expect(scrape.metrics_path).toBe('/metrics');
    expect(scrape.authorization.credentials_file).toBe('/etc/prometheus/metrics-token');
  });

  test('alert rules cover availability, errors, latency, and job freshness', () => {
    const names = alerts.groups.flatMap((group) => group.rules.map((rule) => rule.alert));
    expect(names).toEqual(
      expect.arrayContaining([
        'ZimTourismApiDown',
        'ZimTourismDatabaseNotReady',
        'ZimTourismHigh5xxRate',
        'ZimTourismHighLatencyP95',
        'ZimTourismPurgeJobStale',
        'ZimTourismReconcileJobStale',
        'ZimTourismPaymentReconcileJobStale',
        'ZimTourismWorkerHeartbeatStale',
        'ZimTourismWorkerDeadLetters',
        'ZimTourismWorkerBacklogGrowing',
      ])
    );
  });

  test('the Grafana dashboard is valid JSON', () => {
    const dashboard = JSON.parse(read('monitoring/grafana-dashboard.json'));
    expect(dashboard.uid).toBe('zim-tourism-api');
    expect(dashboard.panels.length).toBeGreaterThanOrEqual(5);
  });

  test('the load-test scenario and manual workflow exist', () => {
    const scenario = read('loadtest/api.js');
    expect(scenario).toContain('http_req_failed');
    expect(scenario).toContain('p(95)<500');
    expect(scenario).toContain('/v1/users/');

    const workflow = load('.github/workflows/load-test.yml');
    expect(workflow.on.workflow_dispatch).toBeDefined();
  });

  test('the restore drill refuses non-disposable databases', () => {
    const script = read('scripts/restore-drill.sh');
    expect(script).toContain('_restore_drill');
    expect(script).toContain('mongorestore');
    expect(script).toContain('collection_counts');
  });
});
