# OPS-5 implementation notes

Date: 2026-12-25

This change implements `OPS-5` (supply-chain and deployment automation) from the
[production-readiness remediation plan](./PRODUCTION_READINESS_REMEDIATION_PLAN.md).

## Immutable GitHub Action pins

Every workflow `uses:` reference now names a reviewed 40-character commit SHA,
with the corresponding version in a comment:

| Action | Version | Pinned commit |
| --- | --- | --- |
| `actions/checkout` | `v7` | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | `v7` | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `actions/upload-artifact` | `v7` | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| `actions/download-artifact` | `v7` | `37930b1c2abaa49bbe596cd826c3c89aef350131` |
| `aquasecurity/trivy-action` | `v0.36.0` | `a9c7b0f06e461e9d4b4d1711f154ee024b8d7ab8` |
| `grafana/setup-k6-action` | `v1.3.0` | `c47136d33d365efbeb9ae7266908b5dcf98cdece` |

The pins cover `.github/workflows/ci.yml`, `security.yml`, `release.yml`, and
`load-test.yml`. The new `deploy.yml` has no third-party action dependency.
`tests/unit/config/supplyChain.test.js` enforces the full-SHA convention for
every workflow `uses:`.

## Branch gate and required checks

The repository's active default-branch ruleset `Protect main` was updated via
the GitHub API on 2026-12-25. It continues to prohibit branch deletion and
non-fast-forward updates, requires pull requests, and has no bypass actors. It
now also requires these GitHub Actions check contexts with strict up-to-date
branches:

- `test` — `yarn lint`, generated OpenAPI/SDK drift, `yarn audit:prod`, Jest;
- `build-scan` — Compose validation, container build, smoke test, SBOM, Trivy;
- `Analyze (actions)` and `Analyze (javascript-typescript)` — CodeQL languages.

The reviewed ruleset payload is
[deploy/github-ruleset-main.example.json](../deploy/github-ruleset-main.example.json);
[scripts/apply-github-ruleset.sh](../scripts/apply-github-ruleset.sh) reapplies it
with an admin-scoped `gh` token and prints the resulting enforcement. The
`production` environment reviewer from OPS-1 remains the deployment approval
gate.

While verifying release evidence, this change also corrected a latent release
blocker: aggregate `CodeQL` is a code-scanning analysis rather than a check-run.
The Release workflow now verifies commit-scoped CodeQL analyses for both
`/language:actions` and `/language:javascript-typescript` instead of looking for
a nonexistent check-run context. Its check-run loop covers `test`, `build-scan`,
and both language-analysis jobs.

## Dependabot, scheduled CVE scan, and re-scan before promotion

- `.github/dependabot.yml` now covers the **Docker** ecosystem in addition to npm
  and github-actions. Docker base-image updates are grouped into a weekly PR
  (`base-images`) with `open-pull-requests-limit: 5`.
- `Container Security` now also runs on a daily **03:17 UTC** schedule and via
  `workflow_dispatch`. Scheduled runs rebuild and scan the default branch for
  newly disclosed critical CVEs; they do not push a candidate image (publishing
  remains limited to pushes to `master`).
- The Release `prepare` job performs a fresh critical Trivy scan of the exact
  candidate `repo@sha256:...` digest **after** downloading the original evidence
  and **before** the production reviewer can promote it. A newly disclosed
  critical CVE therefore fails the release even if the original push build had
  passed. The release still promotes only the previously scanned immutable digest
  and attaches its CycloneDX SBOM and manifest.

## Repeatable deploy and rollback

Added `.github/workflows/deploy.yml`, dispatched manually against a published
release version:

1. downloads the immutable `release-manifest.json` and SBOM from that GitHub
   release;
2. validates the manifest version, image reference, digest format, and commit;
3. verifies the GHCR release tag resolves to that digest and the immutable
   `repo@sha256:...` manifest exists;
4. requires the GitHub `production` environment reviewer;
5. sends the platform deployment webhook a JSON payload containing the service,
   version, `imageReference` (digest-pinned), digest, commit, reason, and actor;
6. waits up to five minutes for production `/health` and `/ready` both to return
   200; and
7. records the deploy and rollback commands in the workflow step summary.

Prerequisites are repository secrets `PRODUCTION_DEPLOY_WEBHOOK_URL`,
`PRODUCTION_DEPLOY_WEBHOOK_TOKEN`, and `PRODUCTION_BASE_URL`. The platform hook
must replace the running service revision with the supplied immutable digest;
no rebuild or mutable `latest` tag is involved.

The Release manifest now records `deployment.command`,
`rollback.previousVersion`, and `rollback.command`; release notes include the
same digest and commands. The previous published release is found at release
time and recorded for rollback. Rollback is the same workflow with the previous
version:

```bash
gh workflow run deploy.yml -f version=v1.3.2 -f reason=rollback-from-v1.4.0
```

The full runbook is in
[OPERATIONS.md](./OPERATIONS.md#deploy-or-roll-back-a-published-release).
If a schema migration ran, restore the matching managed backup/PITR as well;
index migrations are not auto-reversed.

## Verification

Run on 2026-12-25 with Node.js 26 and isolated MongoDB:

| Check | Result |
| --- | --- |
| Full Jest suite | **118 suites / 802 tests passed** |
| `yarn lint` | Passed |
| `yarn audit:prod` | No production critical/high advisories |
| Prettier on changed JS and `git diff --check` | Passed |
| Workflow YAML parse + embedded `bash -n` | Passed for all updated workflows |
| Action pin assertions | All `uses:` full SHA pins passed |
| Repository ruleset | `Protect main` active; 4 required check contexts; no bypass actors |
| Local deploy workflow execution | Not run: production platform webhook/URL secrets are not available |

New test file: `tests/unit/config/supplyChain.test.js` (6 tests covering action
pins, Dependabot Docker config, scheduled/manual scan, release-time re-scan,
deploy/rollback workflow, and the required-check ruleset).

## Operator gates before launch

1. Create the `production` environment reviewer if it is not already set.
2. Register the platform deployment webhook (the contract above), set
   `PRODUCTION_DEPLOY_WEBHOOK_URL`, `PRODUCTION_DEPLOY_WEBHOOK_TOKEN`, and
   `PRODUCTION_BASE_URL`.
3. Run a real deploy and rollback through the Deploy workflow against the
   staging/production platform, confirming readiness and recording the deployed
   digest and rollback command.
4. Keep the ruleset applied in repository settings; the checked-in JSON and
   apply script are the reviewable source of truth.
