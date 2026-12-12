# Load test

[k6](https://k6.io/) scenario covering the main read paths and one authenticated
write path.

## Prerequisites

- A running API with seeded or otherwise representative data.
- A dedicated load-test account. The write scenario repeatedly updates that
  account's username, so do not use a real user.
- `k6` installed locally, or use the **Load Test** GitHub Actions workflow.

## Run

```bash
BASE_URL=https://staging-api.example.com \
EMAIL=loadtest@example.com \
PASSWORD='...' \
k6 run loadtest/api.js
```

Use a staging or pre-production URL. Do not point this at production without
the owner's approval and a rollback/abort plan.

## What it covers

- `GET /v1/tours`
- `GET /v1/attractions`
- `GET /v1/destinations`
- `PATCH /v1/users/:userId` (self-service username update)

The thresholds are `http_req_failed < 1%` and `http_req_duration p95 < 500 ms`.

## Baseline

Record the k6 summary (request rate, p95/p99, failure rate, VUs) in the PR or
operations notes for the environment you tested. Re-run after changes that
affect Mongo indexes, response payloads, compression, or rate limits.
