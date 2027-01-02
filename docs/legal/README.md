# Legal seed content

This directory holds version-controlled seeds for the runtime legal content
registry (`LegalDocument`). The API publishes legal documents from the
database and stores an immutable checksum for every published version.

> **Release gate:** these files are engineering drafts, not legal advice. Every
> document must be reviewed and approved by qualified Zimbabwean counsel (and,
> where relevant, the Data Protection Officer) before it is published. Do not
> publish a document while any placeholder remains unresolved or while an open
> business decision listed in
> [OPERATOR_ONBOARDING_IMPLEMENTATION.md](../OPERATOR_ONBOARDING_IMPLEMENTATION.md)
> (section 18) affects its content.

## Files

- `manifest.json` — declares each document's `kind`, `version`, `effectiveAt`,
  and Markdown `file`.
- `privacy-policy.md` — traveler privacy notice (CDPA).
- `terms-of-service.md` — intermediary terms.
- `refund-policy.md` — tiered cancellation/refund policy. Contains
  `refundPolicy.*` placeholders that stay unresolved until the cancellation
  tiers and processing-fee decisions (section 18 item 2) are made.
- `park-fee-notice.md` — statutory/park fee notice. Contains `parkFees.*`
  placeholders that stay unresolved until the fee schedule decision
  (section 18 item 3) is made.
- `partner-agreement-template.md` — founding partner agreement. Contains
  `agreement.*` placeholders and must not be published until Phase 2 decisions
  (section 18 items 1, 5, 13) are made.

## Placeholder tokens

Published content resolves `{{token}}` placeholders from `PlatformSettings`
and document metadata. A token that is unknown or resolves to an empty value
blocks publishing with `LEGAL_DOCUMENT_PLACEHOLDERS_UNRESOLVED`. Any leftover
`{{` or `}}` marker is rejected as `malformed-placeholder`.

Supported tokens:

- `{{platform.legalName}}`, `{{platform.tradingName}}`, `{{platform.website}}`
- `{{platform.supportEmail}}`, `{{platform.supportWhatsApp}}`
- `{{platform.dpoEmail}}`, `{{platform.dpoName}}`, `{{platform.dpoPhone}}`
- `{{platform.signatoryName}}`, `{{platform.signatoryTitle}}`
- `{{platform.businessHours}}` (formatted from the CAT business-hours
  calendar)
- `{{document.version}}`, `{{document.effectiveDate}}` (CAT calendar date)

Required platform settings before publishing: legal name, trading name,
website, support WhatsApp (E.164), support email, DPO email, authorised
signatory name and title, and a business-hours calendar in `Africa/Harare`.

## Seeding

1. Set the platform settings through `PUT /v1/admin/legal/settings` as an
   administrator with `legal.publish`.
2. Seed drafts from these files (idempotent; published and retired versions are
   never modified):

   ```bash
   yarn legal:seed --dry-run
   yarn legal:seed
   ```

3. After counsel sign-off, publish as an authorised administrator:

   ```bash
   yarn legal:seed --publish --actor-email admin@example.com --kind privacy_policy,terms_of_service
   ```

   Publishing a kind requires `--actor-email` to identify an account with the
   `legal.publish` permission; the account is recorded as `publishedBy` and in
   the audit event. `--allow-production` is required when
   `NODE_ENV=production`.

4. To publish a new version, add a new manifest entry and file with a new
   `version`, seed it, and publish it. The previously published version is
   retired in the same transaction and remains retrievable for snapshot and
   acceptance evidence.

## Change log

Record every version change in [CHANGELOG.md](./CHANGELOG.md).
