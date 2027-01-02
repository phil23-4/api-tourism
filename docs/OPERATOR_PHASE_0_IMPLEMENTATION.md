# Phase 0 implementation notes — legal content registry, platform settings, and acceptance

Date: 2027-01-02

This change implements the engineering scope of Phase 0 from
[OPERATOR_ONBOARDING_IMPLEMENTATION.md](./OPERATOR_ONBOARDING_IMPLEMENTATION.md).
It adds a versioned legal content registry, a platform settings singleton used
to resolve document placeholders, and append-only policy acceptance evidence.
It does not publish production legal content: counsel review and the open
business decisions in section 18 of the plan remain release gates.

## What changed

### Registry and placeholders

- `src/config/legal.js` declares the five document kinds
  (`privacy_policy`, `terms_of_service`, `refund_policy`,
  `partner_agreement_template`, `park_fee_notice`), statuses, acceptance
  contexts/sources, placeholder tokens, limits, and required settings.
- `src/utils/legalContent.js` resolves `{{token}}` placeholders from
  `PlatformSettings` and document metadata, computes SHA-256 checksums, formats
  the `Africa/Harare` business-hours calendar, and validates optional JSON
  `data` (32 KiB limit, safe keys, JSON-compatible values).
- `src/utils/legalMarkdown.js` renders a conservative Markdown subset to
  sanitised HTML: input is HTML-escaped first, raw HTML never passes through,
  and links are restricted to `http(s)`/`mailto`.

### Models

- `LegalDocument` — unique `{kind, version}`, partial unique index on
  `{kind}` for `status: "published"` (at most one current version), SHA-256
  `checksum`, publisher/retirer metadata, and a save-time immutability guard.
  Drafts are editable; published versions can only transition to retired;
  retired versions never change.
- `PlatformSettings` — singleton keyed `platform` with legal/trading name,
  website, support WhatsApp (E.164), support email, DPO contact, authorised
  signatory, and a business-hours calendar in `Africa/Harare`. Secrets are not
  stored.
- `PolicyAcceptance` — append-only evidence with `kind`, `version`,
  `checksum`, `context`, subject (`user`/`operator`/`guest_contact`), server
  `acceptedAt`, `source`, and minimal evidence; unique per subject + kind +
  version.

### Services and routes

- `platformSettings.service.js` — read/upsert singletons, required-field
  completeness, changed-field audit metadata only.
- `legalDocument.service.js` — draft create/edit, transactional publish with
  placeholder resolution + checksum + retirement of the superseded version,
  retire, paginated admin version history, public current-version reads, and
  internal exact-version lookup (including retired versions) for snapshots.
- `policyAcceptance.service.js` — compares the client-supplied version (and
  optional checksum) with the current published version, rejects stale or
  mismatched acceptance, deduplicates by subject/kind/version, and supports
  internal verified guest-contact acceptance. IP/user-agent hashes are not
  collected by default pending counsel confirmation; evidence stores only the
  request id.
- Public routes: `GET /v1/legal`, `GET /v1/legal/:kind`,
  `POST /v1/legal/acceptances`.
- Admin routes: `/v1/admin/legal/documents` (list/create),
  `/v1/admin/legal/documents/:documentId` (get/edit),
  `.../publish`, `.../retire`, and `/v1/admin/legal/settings` (get/put).
- Permissions: `legal.read`, `legal.publish` (built-in admin receives both).
- Audit actions: `legal_document.created`, `legal_document.updated`,
  `legal_document.published`, `legal_document.retired`,
  `platform_settings.updated`; resource types `legal_document`,
  `platform_settings`, `policy_acceptance`.

### Seeds, docs, and generated artifacts

- `docs/legal/` holds the manifest, five version-controlled Markdown drafts
  (privacy, terms, refund, park-fee notice, partner agreement template),
  placeholder/token documentation, counsel gate, and change log.
- `scripts/seed-legal-documents.js` (`yarn legal:seed`) seeds drafts
  idempotently, never modifies published/retired versions, supports
  `--dry-run`, `--kind`, `--publish`, `--actor-email`, and requires
  `--allow-production` for production writes.
- `docs/API.md`, `docs/OPERATIONS.md`, `docs/ARCHITECTURE.md`, `README.md`,
  `src/docs/legal.yml`, `docs/openapi.json`, and the generated SDK types/client
  are updated.

## Acceptance criteria mapping

| Criterion | Evidence |
| --- | --- |
| Publish/retire/test read flow with immutable versions and checksums | Transactional publish retires the previous version and computes the checksum; model/service reject edits to published versions; integration tests cover publish, re-versioning, retire, and retired-version lookup |
| Stale version acceptance rejected | `LEGAL_DOCUMENT_VERSION_STALE` and `LEGAL_DOCUMENT_CHECKSUM_MISMATCH` integration tests |
| Unresolved placeholders fail publish | Placeholder unknown/empty/malformed failures tested; seed refund/park-fee/partner drafts intentionally keep unresolved open-decision tokens |
| Public endpoints expose only current published content | Public list/get filter on `status: "published"`; drafts and retired versions are hidden in tests |
| Admin publish authorised and audited | `authorize('legal.publish')` routes; `legal_document.published`/`retired` audit assertions |
| OpenAPI/SDK regenerated | `yarn openapi:generate`, `yarn sdk:generate`, `yarn sdk:typecheck`; path/schema assertions in `tests/integration/openapi.test.js` |
| Unit/integration tests cover versioning, checksum, stale acceptance | `tests/unit/utils/legalContent.test.js`, `tests/unit/utils/legalMarkdown.test.js`, `tests/unit/services/legalSeed.service.test.js`, `tests/integration/legal.test.js` |

## Verification

Run on 2027-01-02 against a local single-node MongoDB replica set:

- targeted legal unit/integration suites: passed (17 unit tests, 7 integration
  tests);
- full Jest suite: 148 suites / 968 tests passed (including updated backup
  policy collection list and OpenAPI schema assertions);
- `yarn lint`: passed (0 errors; only pre-existing security-plugin warnings);
- `yarn sdk:typecheck`: passed;
- `yarn openapi:generate && yarn sdk:generate`: artifacts regenerated and
  committed;
- `yarn legal:seed --dry-run`: listed all five seed documents; the seed script
  also created and re-read a draft idempotently against a disposable test
  database and rejected publishing without a valid `legal.publish` actor.

## Remaining release gates (not code tasks)

- Counsel/DPO review and sign-off of the legal seed content before publication;
  these files are engineering drafts, not legal advice.
- Resolve section 18 decisions that block publication:
  refund/cancellation tiers and processing fee (item 2), park-fee schedule and
  prepayment split (item 3), commission/payout/notice/term/media terms for the
  partner agreement (items 1, 5, 13), and contact/evidence decisions (item 10).
  Until then, the affected seed documents retain unresolved tokens and the
  publish flow rejects them.
- Populate production `PlatformSettings` with approved legal/trading name,
  website, support contacts, DPO contact, authorised signatory, and business
  hours, then publish the reviewed versions through the admin API or seed
  script.
- Wire Phase 0 acceptance checking into checkout, account creation, and Phase 1
  operator submission when those flows land; guest-contact acceptance requires
  the guest verification flow before exposure.
