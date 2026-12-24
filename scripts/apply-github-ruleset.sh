#!/usr/bin/env bash
#
# Apply the reviewed default-branch ruleset that requires CI (lint/test/audit),
# container image/SBOM/security scans, and both CodeQL language analyses.
# Requires an admin-scoped GitHub token. Run after reviewing the JSON diff.
set -euo pipefail

: "${GITHUB_REPOSITORY:?Set GITHUB_REPOSITORY to owner/repository}"
RULESET_FILE="${RULESET_FILE:-deploy/github-ruleset-main.example.json}"

if [ ! -f "$RULESET_FILE" ]; then
  echo "Ruleset file not found: $RULESET_FILE" >&2
  exit 1
fi

RULESET_ID=$(gh api "repos/${GITHUB_REPOSITORY}/rulesets" \
  --jq '.[] | select(.name == "Protect main") | .id' | head -n 1 || true)
if [ -n "$RULESET_ID" ]; then
  echo "Updating existing ruleset ${RULESET_ID}..."
  gh api --method PUT "repos/${GITHUB_REPOSITORY}/rulesets/${RULESET_ID}" --input "$RULESET_FILE" >/dev/null
else
  echo "Creating ruleset Protect main..."
  RULESET_ID=$(gh api --method POST "repos/${GITHUB_REPOSITORY}/rulesets" --input "$RULESET_FILE" --jq '.id')
fi

gh api "repos/${GITHUB_REPOSITORY}/rulesets/${RULESET_ID}" \
  --jq '{id, name, enforcement, rules: [.rules[] | {type, parameters}]}'
