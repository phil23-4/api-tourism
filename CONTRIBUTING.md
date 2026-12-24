# Contributing to the Zim Tourism API

Thanks for contributing. This guide covers local setup, code conventions, tests,
and the pull-request checklist. By participating you agree to keep discussions
respectful and to license your contributions under the project's MIT license.

## Contents

- [Before you start](#before-you-start)
- [Local setup](#local-setup)
- [Making a change](#making-a-change)
- [Architecture rules](#architecture-rules)
- [Code style](#code-style)
- [Testing](#testing)
- [Database and index changes](#database-and-index-changes)
- [Documentation](#documentation)
- [Security checklist](#security-checklist)
- [Pull request checklist](#pull-request-checklist)
- [Reporting bugs and security issues](#reporting-bugs-and-security-issues)

## Before you start

1. Check existing issues and pull requests to avoid duplicate work.
2. For a large feature, open an issue first so the design can be agreed before you
   write code.
3. Read [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — it explains the layering,
   soft-delete engine, upload pipeline, and background jobs.
4. Keep changes focused. Separate refactors from behavior changes.

## Local setup

Prerequisites: Node.js 26, Yarn 1.22, MongoDB (local, Docker, or Atlas).

```bash
git clone https://github.com/phil23-4/api-tourism.git
cd api-tourism
yarn install                 # runs patch-package + husky install
cp .env.example .env         # set MONGODB_URL, MONGODB_TEST_URL, JWT_SECRET
NODE_ENV=development yarn seed:zimbabwe   # optional demo data
yarn dev                     # http://localhost:3000, Swagger at /v1/docs
```

Tests need a **separate** database whose name ends in `_test`:

```bash
MONGODB_TEST_URL='mongodb://127.0.0.1:27017/zim_tourism_test?replicaSet=rs0' \
  JWT_SECRET=test-secret yarn test
```

The harness refuses to run outside `NODE_ENV=test` or against a database that does
not end in `_test` (it falls back to `MONGODB_URL` only when that name also ends in
`_test`), and wipes collections between tests. Never point
`MONGODB_TEST_URL` at development or production data.

Jest sets `DOTENV_CONFIG_PATH` to an empty fixture and does not load the
repository-root `.env`; provide test settings as process environment variables
(as above) or use `yarn docker:test`. The MongoDB target must be a replica set.
The integration harness runs a multi-document transaction to verify this before
the suite continues.

## Making a change

### Branches

Use a short, descriptive branch name with a type prefix:

```text
feat/tour-availability
fix/review-rating-cache
docs/api-reference
chore/upgrade-mongoose
```

Branch from `master` unless you are coordinating a stacked change.

### Commits

The history follows [Conventional Commits](https://www.conventionalcommits.org/):

```text
feat(seed): add Zimbabwe destinations, attractions, and tours
fix(soft-delete): close remaining operational and API gaps
docs(readme): correct environment variable reference
```

- One logical change per commit; keep the subject imperative and ≤ 72 characters.
- Explain **why** in the body when the change is not obvious.
- Do not commit `.env`, credentials, database dumps, or generated coverage output.

### Pull requests

- Describe the problem, the approach, and how you verified it.
- Link the issue (`Closes #123`).
- Keep the diff reviewable; split large changes.
- Add or update tests in the same PR.
- Update documentation when behavior or contracts change.

## Architecture rules

The flow is `routes/v1 → controllers → services → models`. Do not query Mongoose
directly from a route.

- **Validation**: every input-accepting mutating route attaches a Joi schema
  covering `params`, `query`, and `body`. Do not read unvalidated input in
  controllers.
- **Errors**: throw `ApiError` (or let Mongoose/Joi errors convert) instead of
  sending an error response from a controller. Wrap handlers in `catchAsync`. One
  legacy branch in tour creation still sends a `400` directly; do not copy it.
- **Authorization**: use the least-privileged right in `config/roles.js`. Enforce
  ownership in the service/controller — do not trust IDs from the body.
- **Soft deletion**: use `softDeleteService.deleteResource` for deletes; never call
  `deleteOne`/`deleteMany` on user content. Consider cascades and rating caches.
- **Uploads**: use `middlewares/upload.js` helpers; validate content, not only the
  MIME type, and clean up replaced assets.
- **Audit**: lifecycle actions (delete/restore/purge/anonymize) must write audit
  events through the soft-delete service.
- **API versions**: `/v1` is public. A breaking change goes to a new version path.
- **No secrets in responses or logs**: passwords and tokens are `private` schema
  paths or never serialized.

See [.github/copilot-instructions.md](./.github/copilot-instructions.md) for the
review priorities and severity vocabulary used on this project.

## Code style

- **ESLint** (Airbnb base + Prettier + Jest + security plugins) and **Prettier**
  define the style. Run `yarn lint` and `yarn prettier` before pushing; staged
  files are auto-formatted by lint-staged through Husky.
- Use CommonJS (`require`/`module.exports`), consistent with the codebase.
- Prefer small functions with JSDoc blocks for exported services and non-obvious
  controllers.
- Keep comments about *why*; delete commented-out code rather than committing it.
- Use `http-status` constants instead of numeric literals for status codes.
- Use `config` exports, never `process.env`, in application code (scripts may read
  `process.env` for flags).

## Testing

| What | Where | Requirement |
| --- | --- | --- |
| HTTP contracts | `tests/integration/*.test.js` | Supertest against `src/app`; cover happy path, validation, auth-negative, and ownership failures |
| Business logic | `tests/unit/**` | Mock models/external services; no database |
| Shared data | `tests/fixtures/` | Reuse `userOne`, `admin`, token fixtures |

```bash
yarn test          # serial Jest run with coverage of open handles
yarn test:watch    # watch mode
yarn coverage      # coverage report (text, lcov, clover, html)
```

Guidelines:

- Tests must be non-destructive: only the guarded `_test` database is used.
- Clean up created documents through the shared `setupTestDB` helper; do not depend
  on test ordering.
- Prefer behavior assertions over implementation details.
- New service logic needs a unit test; new endpoints need integration tests,
  including at least one `401`/`403` case.
- Mock external services (Cloudinary, SMTP) — tests must not require network access.

## Database and index changes

- Add indexes for fields used in filters and sorts; avoid unbounded `.find()`.
- Keep the unique/partial indexes for reviews, users, and pending restore requests
  intact; they encode business rules.
- If you change indexes on an existing deployment, update
  `scripts/migrate-indexes.js` (or add a migration) and document the upgrade in
  the PR. Startup awaits `model.init()`, but it cannot drop stale indexes.
- Describe any collection/field change in the PR and note whether existing data
  needs a backfill (see `scripts/backfill-*.js` for the pattern).
- Do not break soft-delete semantics: new models that hold user content should use
  the `softDelete` plugin.

## Documentation

Documentation is part of the change, not an afterthought:

- Update [README.md](./README.md) for setup, commands, or feature changes.
- Update [docs/API.md](./docs/API.md) for any request/response/status/auth change.
- Update Swagger annotations (`src/routes/v1/*.js` or `src/docs/*.yml`) so
  `/v1/docs` stays truthful.
- Update [docs/CONFIGURATION.md](./docs/CONFIGURATION.md) when adding an
  environment variable, and add it to `.env.example`.
- Update [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for cross-cutting changes
  (auth, soft delete, uploads, jobs).
- Update [docs/OPERATIONS.md](./docs/OPERATIONS.md) for deployment or job changes.

Style: short sentences, present tense, fenced code blocks with language tags, and
relative links between docs. Prefer concrete examples over adjectives.

## Security checklist

Before requesting review, confirm:

- [ ] No secrets, tokens, or real credentials in code, tests, fixtures, or logs.
- [ ] Every non-public route has `auth(...rights)` with the correct right.
- [ ] Ownership is verified server-side (reviews, profiles, content, restore).
- [ ] Request input is validated; `stripUnknown` remains enabled.
- [ ] No raw `req.body` is passed into a Mongoose write without whitelisting.
- [ ] No object payload from `req.query` reaches a Mongoose filter unchecked
      (NoSQL injection).
- [ ] Uploads enforce size/type/content limits and clean up failures.
- [ ] Errors do not leak stack traces or internal details in production.
- [ ] New dependencies are justified and audited (`yarn audit`).

If you discover a vulnerability, do not open a public issue; contact the
maintainer privately (see below).

## Pull request checklist

- [ ] Branch is up to date with `master`.
- [ ] `yarn lint` passes.
- [ ] `yarn prettier` passes (or `yarn prettier:fix` was run).
- [ ] `yarn test` passes for the affected suites.
- [ ] New behavior has tests, including auth-negative cases.
- [ ] API docs, Swagger, configuration docs, and `.env.example` are updated.
- [ ] No debug logging, commented-out code, or unrelated formatting churn.
- [ ] Breaking changes are called out explicitly.

## Reporting bugs and security issues

- **Bugs/features**: open a GitHub issue with steps to reproduce, expected vs.
  actual behavior, and relevant logs with secrets removed.
- **Security issues**: report privately to the maintainer
  (`francis@phillipchapita.com`) rather than in a public issue. Include a
  reproduction and impact assessment; allow time for a fix before disclosure.
