# Operator Onboarding, Legal Documents & Booking Fulfilment: Implementation Plan

Status: Phase 0 engineering implemented (2027-01-02, see
[OPERATOR_PHASE_0_IMPLEMENTATION.md](./OPERATOR_PHASE_0_IMPLEMENTATION.md));
initial publication of legal content remains gated on counsel review and the
section 18 decisions. Phases 1–7 remain proposed. This document is a delivery
plan, not an API contract. Exact payloads, status codes, and field names are
captured in [API.md](./API.md) and the generated OpenAPI document as each phase
lands.

Source inputs (provided 2027-01-01, outside the repository):

- `zimbabwe_operator_onboarding_checklist.md` — operator verification,
  commercial terms, media, settlement, and go-live checklist.
- `offline_booking_voucher_template.md` — traveler-facing booking voucher.
- `privacy_policy.md` — traveler privacy notice for CDPA compliance.
- `terms_of_service_refund_policy.md` — intermediary terms and tiered
  cancellation/refund policy.
- `founding_partner_agreement.md` — 12-month operator partner contract.

Related repository documents:
[IMPLEMENTATION_GUIDELINES.md](./IMPLEMENTATION_GUIDELINES.md),
[ARCHITECTURE.md](./ARCHITECTURE.md),
[PRIVACY.md](./PRIVACY.md),
[PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md),
[OPERATIONS.md](./OPERATIONS.md),
[CONFIGURATION.md](./CONFIGURATION.md).

The source inputs are operational and legal templates with unresolved
placeholders (`[Platform Name]`, `[10% / 12%]`, `[Date]`, bank details, park
fees, etc.). They must not be published with unresolved placeholders. They are
also not legal advice: publish only after review by qualified Zimbabwean
counsel. This plan treats that review as a release gate, not a code task.

## 1. Goals, scope and non-goals

**Goals**

1. Turn the onboarding checklist into a server-enforced workflow: an operator
   cannot be listed until licensing, commercial terms, assets, settlement,
   agreement, and the test lead are complete and verified.
2. Make the four legal/policy documents versioned, data-driven artefacts that
   the platform renders, accepts, and snapshots — never hand-edited copies.
3. Generate an immutable, offline-readable booking voucher snapshot at
   confirmation, and make cancellation, refunds, commission, and payouts match
   the published terms and the partner agreement.
4. Keep evidence, identity, bank, and guest-sensitive data private by default,
   with retention and data-subject rights that match the published privacy
   notice.

**In scope:** API models, services, routes, validation, permissions, audit,
workers, configuration, tests, OpenAPI/SDK, and operational/legal runbooks.

**Out of scope:** frontend implementation, payment-gateway changes, an
e-signature vendor contract, ZTA API integration (no public ZTA API is assumed),
and legal advice. The source templates are seeded content, not a substitute for
counsel review.

**Assumptions**

- Existing conventions hold: `USD`/`ZiG` integer minor units, no cross-currency
  aggregation, requests/responses allow-listed, retryable writes idempotent,
  audit actions declared in [audit.js](../src/config/audit.js), permissions
  declared in [permissions.js](../src/config/permissions.js).
- Business dates/times are interpreted in `Africa/Harare` (CAT). See
  [productTime.js](../src/utils/productTime.js). Stored timestamps remain UTC.
- Existing discovery, booking, payment, refund, and ledger behavior must keep
  working for records created before this feature lands.
- New AWS resources, if any are needed (for example private evidence storage),
  are created in the project's selected Region; no cross-Region replication.

## 2. How to read this plan

Each phase states **why**, **steps**, **alternatives and trade-offs**, **best
practices and flags**, and **acceptance criteria**. Shared rules in section 4
apply to every phase. Section 14 holds the cross-phase permission, audit, job,
and configuration registers. Section 18 lists decisions that must be made by
the business or counsel before the affected phase can complete.
Section 21 is the legal and compliance register; it identifies obligations
that need counsel/operator review in addition to the engineering work.

Recommended delivery order is Phase 0 through Phase 7 (section 20). Phases 0
and 1 are the smallest enforceable slice and should ship first.

## 3. Current state: what we reuse and what is missing

### 3.1 Building blocks to reuse

| Capability | Existing implementation | How this plan uses it |
| --- | --- | --- |
| Verification state machine | `GuideProfile` with `profileType: 'guide' \| 'operator'`, licence block, and `verification.status` in [guideProfile.model.js](../src/models/guideProfile.model.js); admin verify/reject/suspend in [guideAdmin.route.js](../src/routes/v1/guideAdmin.route.js) | Pattern for operator/sector verification. A new `Operator` model is recommended (see Phase 1) rather than overloading this directory profile. |
| Audit taxonomy | Append-only `auditActions` / `auditResourceTypes` in [audit.js](../src/config/audit.js), `auditService` | Add new actions/resource types before any writer uses them. |
| Permissions | Granular catalogue and legacy rights in [permissions.js](../src/config/permissions.js), role resolution in [roles.js](../src/config/roles.js) | Add operator, agreement, legal, and inquiry permissions; admin gets all catalogue permissions automatically. |
| Notifications | Durable outbox with retries, dedupe keys, `respectPreferences`, email/SMS/WhatsApp providers in [notification.service.js](../src/services/notification.service.js) and [whatsapp.provider.js](../src/services/notifications/whatsapp.provider.js); templates in [defaultTemplates.js](../src/services/notifications/defaultTemplates.js) | Operator lead alerts, expiry reminders, voucher delivery, refund notices, and test alerts. `Notification.recipient` is already a string and `user` is optional, so operator contacts fit; `respectPreferences: false` is available for contractual/business alerts. |
| Media | Cloudinary image upload, validation, asset/reference tracking in [upload.service.js](../src/services/upload.service.js), [media.service.js](../src/services/media.service.js), [mediaAsset.model.js](../src/models/mediaAsset.model.js) | Listing photos with orientation/resolution checks. **Not** suitable as-is for evidence documents: it accepts images only and stores public URLs. |
| Payments | Stripe and Paynow/EcoCash providers in [payment.service.js](../src/services/payment.service.js); no card/CVV/PIN storage | Voucher payment block, deposit/balance, refunds to original method. |
| Booking lifecycle | Holds, departures, status transitions, currency-correct snapshots, single-tier cancellation policy in [booking.model.js](../src/models/booking.model.js) and [booking.service.js](../src/services/booking.service.js) | Extend guest/pricing/policy snapshots; replace/complement the single threshold with tiered policy snapshots. |
| Refunds, invoices, credit notes | [refund.model.js](../src/models/refund.model.js), [invoice.service.js](../src/services/invoice.service.js), `CreditNote`, share links, payment reconciliation | Tiered refund execution, voucher share-link pattern, date-change credit. |
| Ledger and payouts | `LedgerEntry` types/accounts including `operator_payable` in [ledgerEntry.model.js](../src/models/ledgerEntry.model.js); [payout.service.js](../src/services/payout.service.js); [payoutAccount.model.js](../src/models/payoutAccount.model.js) (`stripe_connect` only); payouts in USD/ZiG | Commission accrual, payout holds/release schedules, USD Nostro/ZiG/EcoCash settlement methods. There is currently **no commission logic anywhere in `src/`**. |
| Privacy tooling | Consent records ([consentRecord.model.js](../src/models/consentRecord.model.js)), DSAR access/erasure ([privacy.service.js](../src/services/privacy.service.js)), retention config, [PRIVACY.md](./PRIVACY.md) | Policy acceptance records, guest/WhatsApp subject rights, retention jobs for inquiry and trip-sensitive data. Current privacy requests require an authenticated account and support only `access`/`erasure`. |
| Workers | Leased, locked, heartbeat-monitored jobs in [workerJobs.service.js](../src/services/workerJobs.service.js), schedules in [jobs.service.js](../src/services/jobs.service.js), runner [run-worker.js](../scripts/run-worker.js) | Expiry/renewal reminders, retention purge, lead SLA checks, payout release, auto-pause on lapse. |
| Transactions/idempotency | `withTransaction` in [transaction.js](../src/utils/transaction.js); `Idempotency-Key` middleware; conditional transitions | Counter allocation, acceptance, refunds, and state changes. |

### 3.2 Gaps this plan closes

- No operator/legal-entity model, no evidence-document storage with expiry and
  review, no derived `ZTA-Verified` badge, no listing go-live gate.
- No versioned legal/policy content registry or acceptance evidence. Marketing
  consent records do not represent contract acceptance.
- No rate plans (net vs rack, high/low season, resident categories), no
  mandatory-fee line items, no "no hidden costs" invariant.
- No tiered cancellation policy engine; the only model is
  `{ freeCancellationHours, refundPercentage }` with a single threshold.
- No commission accrual, net-payout computation, payout holds, or release
  schedules. Payout availability is ledger-balance based only.
- No private document upload/storage path; the current uploader is public and
  image-only.
- No media-rights/licence records (grantor, scope, channels, term, releases,
  attribution, revocation) and no publish gate or takedown propagation for
  licensed assets; no enforcement of the checklist's photo count, orientation,
  resolution, watermark, or listing-logistics requirements.
- No human-readable booking reference, guest snapshot, or voucher renderer/PDF
  or attachment delivery.
- No operator-directed lead alerts or SLA tracking, no inbound WhatsApp webhook
  or inquiry model, no guest DSAR/correction path, no retention jobs for
  inquiries or post-trip sensitive data.

## 4. Cross-cutting design rules

1. **Server-derived truth.** Readiness, badge eligibility, listing visibility,
   price, commission, and refund tiers are computed by services from stored
   evidence, never accepted from a client. One readiness service is used by
   submit, approval, public listing queries, admin views, and tests.
2. **Versioned content, immutable snapshots.** Legal documents are append-only
   versions. Acceptances, bookings, vouchers, and agreements store the version
   identifier and checksum they relied on. Editing a published version is never
   allowed; publish a new version. Issued vouchers and signed agreements are
   never rewritten.
3. **Registries are the source of truth.** Cancellation tiers, sector document
   requirements, platform contacts, park fee notices, notification types, audit
   actions, and permissions are declared once and consumed by validation,
   services, APIs, and tests.
4. **Money is integer minor units.** Define and test rounding for percentage
   calculations (commission, processing fees, refunds). Use a single currency
   per movement. Never mutate ledger entries; post adjusting entries with new
   dedupe keys.
5. **Time is explicit.** Store UTC timestamps; compute business hours and
   calendar-day policy windows in `Africa/Harare`. Cancellation timing is
   determined by the server receipt timestamp, not the client's claim.
6. **Sensitive data is private by default.** Evidence documents, director IDs,
   bank/merchant details, guest special requests, and identity data are absent
   from public and list DTOs, masked or omitted for unauthorised staff, and
   never placed in audit metadata or logs.
7. **Conditional transitions and idempotency.** State changes use conditional
   updates (`findOneAndUpdate` with expected status) and/or transactions; retry
   paths use idempotency keys and domain dedupe keys. A stale concurrent update
   gets a conflict, not a silent overwrite.
8. **Backward compatibility.** Existing bookings, invoices, reviews, discovery,
   and staff workflows keep working. Old records fall back to legacy policy
   interpretation; new policy/commission terms apply prospectively only.
9. **Operational gates stay visible.** Legal review, ZTA registry checks,
   insurance verification, and photo watermark review are human decisions
   recorded with actor, timestamp, reason, and evidence. Never automate an
   unverifiable claim.

## 5. Phase 0 — Legal content registry, platform settings, and acceptance

**Why:** All four legal/policy documents plus the park-fee notice are versioned
content with placeholders, effective dates, and acceptance evidence. A single
registry prevents the voucher, agreement, policies, and emails from drifting.

**Steps**

1. Add `LegalDocument` and `legalDocument.service.js`.
   - `kind`: `privacy_policy`, `terms_of_service`, `refund_policy`,
     `partner_agreement_template`, `park_fee_notice`.
   - Fields: `version`, `effectiveAt`, `publishedAt`, `status`
     (`draft`/`published`/`retired`), `bodyMarkdown` (sanitised rendering),
     optional validated `data` (structured park fees or terms parameters),
     `checksum` (SHA-256 of resolved body), `publishedBy`.
   - Unique `{ kind, version }`. At most one version per kind is in effect at a
     given time; publishing retires/supersedes prior versions while retaining
     them for snapshot lookups.
   - Public read returns the current effective published version with version,
     effective date, checksum, and rendered content. Internal lookup by exact
     version is used for snapshots and evidence.
2. Add `PlatformSettings` singleton: platform legal/trading name, website,
   support WhatsApp, support email, DPO contact, business-hours calendar
   (weekdays/hours in `Africa/Harare`), and authorised signatory/title.
   Placeholders in published content are resolved from these settings at
   publish time, so later contact changes require a new version. Keep secrets
   out of this document; back it with configuration for non-UI settings.
3. Add a `PolicyAcceptance` record: `kind`, `version`, `checksum`,
   `context` (`account_creation`/`checkout`/`operator_submission`),
   `userId`/`operatorId`/verified guest contact as applicable, `acceptedAt`,
   `source`, and minimal evidence. Unique per subject + kind + version.
   Server compares the client-supplied version with the currently effective
   published version and rejects stale/mismatched acceptance.
4. Add public and admin routes, permission `legal.publish`, audit actions
   `legal_document.published` / `legal_document.retired`, OpenAPI entries, and
   tests. Seed reviewed templates from version-controlled files (for example
   `docs/legal/`) through a script; validate all placeholders are resolved and
   required fields present before publishing.
5. Publish initial reviewed versions of privacy, terms, refund policy, and park
   fee notice; publish the partner agreement template only when commission,
   payout, and contact placeholders are decided (Phase 2).

**Alternatives and trade-offs**

- **Markdown files in git only:** simplest and reviewable, but cannot tie
  acceptance to a runtime version/checksum or schedule effective dates without
  a deploy. Keep repo files as seeds; runtime registry for publication.
- **External CMS:** richer editing but adds a processor/vendor and public
  content dependency. Not justified for five documents.
- **Reuse `ConsentRecord` for contract acceptance:** avoids a model, but mixes
  marketing consent (withdrawable) with contract acceptance (evidence of
  agreement). Use a separate record and keep consent semantics unchanged.

**Best practices and flags**

- Never mutate published content; validate checksum and placeholder
  completeness on publish. Sanitise rendered HTML/Markdown; the content source
  is admin-only but XSS is still a risk.
- Acceptance timestamps come from the server. Store IP/user-agent only if
  needed for evidence, and treat them as personal data (hash or minimise);
  confirm with counsel.
- Do not claim legal effect from a policy page alone; counsel review and
  effective-date sign-off are release gates.

**Acceptance criteria**

- Publish/retire/test read flow with immutable versions and checksums; stale
  version acceptance is rejected at checkout/operator submission.
- Unresolved placeholders fail publish; public endpoints expose only current
  published content; admin publish is authorised and audited.
- OpenAPI/SDK regenerated; unit/integration tests cover versioning, checksum,
  and stale acceptance.

## 6. Phase 1 — Operator onboarding, verification, and listing gate

**Why:** This is the enforceable trust layer from the checklist: organisations
prove who they are and their sector licences, staff verify evidence, and only
approved, unexpired operators can have live listings and carry the badge.

**Steps**

1. Add `Operator` model, owned by a user account (owner for v1; team members
   are a later extension).
   - `legal`: registered name, trading name, registration number/type
     (CR14/CR6/Certificate of Incorporation), director ID/name (encrypted at
     rest, masked in list views), document references.
   - `sectors`: array of `lodge`, `boutique_stay`, `tour_guide`, `transfer`.
   - `zta`: registration number, certificate document, expiry driven by the
     document, verified/rejected decision, verification actor/time.
   - `contacts`: primary WhatsApp (E.164), backup email, business hours/timezone
     (default CAT), response target.
   - `settlement`: currency/method and bank or EcoCash merchant details
     (encrypted, never public).
   - `status`: `draft`, `submitted`, `in_review`, `approved`, `rejected`,
     `suspended`; actor/time/reason fields and listing-live derivation.
2. Add `OperatorDocument` model (separate collection, not embedded):
   `operator`, `kind` (`zta_certificate`, `company_registration`,
   `director_id`, `pro_guide_licence`, `learner_guide_licence`,
   `passenger_liability_insurance`, `public_liability_insurance`,
   `operator_permit`, `other`), number/issuer/issuedAt/expiresAt, private asset
   reference, `status` (`pending`, `verified`, `rejected`, `expired`),
   review actor/time/reason, submittedBy. Index on expiry and
   `{ operator, kind, status }`.
3. Add a sector-requirements registry (for example
   `src/config/operatorRequirements.js`): all operators need ZTA certificate,
   company registration, director ID; tour guides need Pro/Learner Guide
   licence; transfer providers need Passenger Liability Insurance and operator
   permits; lodges/boutique stays need Public Liability Insurance. Expose the
   registry to validation, readiness, admin views, and tests.
4. Add `operatorReadiness.service.js`: pure computation returning
   `{ ready, missing, blockers }` from operator, document status/expiry,
   sector rules, agreement, commercial terms, media/licence results from
   Phase 1B, and test-lead results as later phases land. Submit and approval
   use it; listing queries use the
   derived live state; no stored checklist booleans.
5. Implement transitions: operator edits draft/rejected records and submits;
   sensitive edits to an approved operator reset verification/review; admin
   verifies/rejects individual documents and approves/rejects/suspends/reinstates
   the operator; reinstatement re-runs readiness. Use conditional updates,
   audit events, and notifications to the owner.
6. Gate listings: add `operator` and a publish state to `Tour` (or the listing
   wrapper decided in section 18) so public discovery/search/bookings only
   expose listings whose operator is approved/live and whose required
   documents are unexpired. The badge `ZTA-Verified` is derived from a verified
   ZTA document with a future expiry and an active operator; it disappears the
   moment the certificate expires or the operator is suspended.
7. Add permissions `operators.read`, `operators.verify`, `operators.manage`,
   audit actions/resource types, admin and self-service routes
   (`/v1/operators/me...`, `/v1/admin/operators...`), and public allow-listed
   DTOs (badge/verification summary only).
8. Add expiry handling: scheduled job reminds the owner at configured intervals
   (for example 30/14/7 days), and on expiry pauses the listing, invalidates
   the badge, and notifies the owner. Provide an admin override/grace mechanism
   with reason and expiry, audited, for renewal evidence in progress.

**Private evidence storage (required, not optional)**

The current upload path accepts images only and stores public Cloudinary URLs
([upload.service.js](../src/services/upload.service.js)). Evidence documents
(PDF, JPEG, PNG) must use a separate private storage path with short-lived
signed downloads, strict type/size validation (content sniffing, no
executables), malware scanning or gatekeeping, and access limited to the
owning operator and authorised staff. Options: Cloudinary
authenticated/private resource types with signed delivery, or a private object
bucket (S3 or equivalent) in the project's selected Region with presigned GET
URLs. Either way, never expose raw URLs, never reuse the public image folder,
and log downloads.

**Alternatives and trade-offs**

- **Extend `GuideProfile` (already has `profileType: 'operator'`)**: least new
  code and reuses the existing verification endpoints, but it conflates a
  public directory profile with a commercial legal entity and lacks
  multi-listing ownership, evidence documents, insurance/permit tracking,
  settlement, and agreements. Recommended: new `Operator` with an optional
  link from `GuideProfile` for guide directory data. Migrate any existing
  verified operator-type profiles into the new model only after review.
- **Store checklist booleans**: easy UI, but drifts from evidence and can grant
  go-live on stale data. Recommend derived readiness only.
- **Listing model:** add `operator` + publish state to `Tour` for the first
  release (minimal disruption; existing search/booking reuse), and introduce a
  generic `Listing` wrapper later if lodges/boutique stays/transfers need
  non-tour inventory. The gate lives in one service, so the migration is
  mechanical. Decide before building accommodation inventory.
- **Auto-suspend vs flag-only on expiry:** flag-only avoids over-blocking but
  lets a badge/listing outlive the evidence. Recommended: auto-pause listing
  and badge with advance reminders and an audited admin grace override.

**Best practices and flags**

- Encrypt director ID and bank/merchant details with a dedicated data
  encryption keyring (do not reuse MFA keys blindly); mask in list responses;
  omit from public DTOs; never log. Extend the DSAR export/erasure allow-lists
  deliberately to these new models.
- Evidence documents and review notes may contain personal data; set retention
  and deletion behavior for rejected/superseded evidence and legal holds.
- Lock down upload security: validate format from bytes, cap size, keep files
  private, consider antivirus scanning, and avoid user-controlled filenames.
- Treat expiry in UTC with date-only semantics resolved in CAT (end of day)
  and test around midnight. A document expiring today is not automatically
  valid tomorrow.
- Avoid granting a public "ZTA-Verified" label from client-provided fields;
  use the same derived predicate for display, filters, and agreements.

**Acceptance criteria**

- Operators can register, upload evidence, submit; admins can review documents
  and approve/reject/suspend/reinstate; every action is audited and
  authorised.
- Public discovery/search/booking never exposes unapproved, suspended, or
  expired-evidence listings; badge matches derived state.
- Private documents are not reachable by public URL; unauthorised access is
  rejected and tested; sensitive fields never appear in public/list DTOs.
- Expiry reminders and auto-pause run via the worker runtime with locks and
  heartbeats; tests cover expiry boundaries, race conditions, and reset on
  sensitive edits.
- Existing guide directory verification continues to work; migration of legacy
  operator-type profiles is documented and idempotent.

## 7. Phase 1B — Listing media, logistics, and media licensing

**Why:** The checklist requires 8–15 high-resolution landscape photos (no
heavy watermarks), and the partner agreement grants the platform a
non-exclusive licence to display submitted photos, logos, and descriptions on
the website, social media, and itinerary proposals. A blanket contract clause
is not enough to know whether an individual asset belongs to the operator, a
photographer, or a stock library; which channels, territory, and term apply;
whether identifiable people or children have releases; or what must be removed
on termination or revocation. Licensing must be recorded per grant, tied to
assets, enforced before publication, and revocable.

The listing's logistics/access notes (exact GPS pin, 4x4 vs sedan dry/wet
season suitability, power/solar backup, Wi-Fi/mobile coverage) belong here too
because they share the same listing publish/readiness gate and booking/voucher
snapshot.

**Steps**

1. Add a `MediaLicence` model separate from
   [mediaAsset.model.js](../src/models/mediaAsset.model.js):
   - grantor (`operator`, `photographer`, `platform`, `stock_provider`,
     `guest`), operator reference, grantor name/contact, source
     (`operator_upload`, `platform_shoot`, `stock`, `guest_submission`,
     `legacy`);
   - scope: permitted `channels` (`website`, `social_media`,
     `itinerary_proposals`, `email_whatsapp`, `print`, `paid_ads`,
     `ai_training` — default only to the agreement's promotional channels),
     purpose (promote the operator's services), territory, term (`startAt`/
     `endAt`, or tied to the active agreement term), non-exclusive flag,
     service-provider sublicensing (CDN/Cloudinary/agencies only), attribution
     (required/text), derivatives allowed (crop/resize/composite), and any
     restrictions;
   - evidence: `PartnerAgreement` version/checksum reference or a private
     uploaded licence/release document, licence-terms version/checksum,
     attestation statement version, granting user, acceptedAt;
   - status (`pending_review`, `approved`, `rejected`, `revoked`, `expired`),
     reviewer/time/reason, revocation reason/time, optional private release
     documents.
   - One licence can cover a batch of assets; add a required `licence`
     reference (and derived `rightsStatus`) to `MediaAsset`, or a join record,
     so each asset's grant is unambiguous. Keep `MediaReference` for takedown
     propagation across listings/attractions/profiles.
2. Define the grant paths in the upload flow:
   - **Operator-owned media under the signed agreement:** in-upload
     attestation ("I own or have authority to license this media; no
     unapproved identifiable people; no third-party rights conflict") recorded
     with user/timestamp/statement version; the signed agreement supplies the
     blanket grant. Admin spot-checks and can reject/hold with reason.
   - **Third-party photographer/agency media:** require separate licence
     evidence covering platform promotional channels, term, territory,
     attribution, and derivative rights; verify before publishing.
     Unverified means not public.
   - **Platform-commissioned or stock media:** internal platform licence
     record; stock requires source, licence ID, expiry, permitted uses, and
     attribution. Keep stock exceptional and ensure it does not misrepresent
     the property.
   - **Traveller/guest-submitted media:** separate licence and consent from
     the submitting traveller (the operator agreement does not cover it);
     require model releases for identifiable people and guardian consent for
     minors, or blur/reject.
   - **Logos/trademarks:** limited display licence for promotion only; record
     brand guidelines if any.
3. Handle identifiable people and releases: model/property releases are
   required where identifiable people (guests, staff, children) appear; record
   release evidence privately on the licence with expiry/scope; reject or blur
   when unavailable. Images of people are personal data: link this to the
   privacy DSAR/retention work and make sure a rights/erasure request can
   trigger takedown.
4. Extend the media upload/attach path
   ([media.service.js](../src/services/media.service.js),
   [upload.service.js](../src/services/upload.service.js), media routes and
   validation) for listing assets: require a licence choice plus attestation
   or separate evidence on upload, store assets as `pending_review`, and block
   attaching/publishing unapproved assets to public resources. Licence/release
   evidence uses the private evidence storage from Phase 1, never the public
   media folder.
5. Add admin review and the listing-asset gate: rights evidence,
   resolution/orientation, the watermark rule ("no heavy watermarks" needs an
   objective SOP), alt text, and categories/tags (exterior, rooms/vehicles,
   common areas, dining, key activities). Readiness requires 8–15 approved
   landscape photos above a configurable minimum resolution (for example
   width > height and a minimum dimension), each with an approved licence.
   Keep the photo count/minimums in the requirements registry, not scattered
   literals.
6. Add listing logistics fields: exact GPS pin (the existing GeoJSON
   `location` can hold the point; add an address/access description),
   road-access suitability for dry vs wet season (4x4 vs sedan),
   power/solar backup setup, and Wi-Fi/mobile coverage notes. Add
   operator-facing edit routes and allow-listed public DTO fields; include the
   resolved values in the booking/voucher snapshot (Phase 4).
7. Enforce licensed use at publication and delivery:
   - Public listing/search/media responses return only assets whose rights
     status is approved AND whose licence scope includes the usage/channel AND
     whose term is active; exclude pending/rejected/expired/revoked assets.
   - Enforce channel scope for API-delivered use (website, itinerary proposal
     exports, booking/voucher media). Off-platform social posts and print need
     an ops checklist; expose an allowed-use summary to staff and record where
     an asset was used where practical.
   - Honour attribution by exposing a credit line on the public DTO/renderer
     when required; keep licence/release documents and grantor contact details
     out of public responses.
   - Strip EXIF location/camera metadata from public derivatives after review
     (keep originals private if needed for evidence). Do not strip copyright
     management information where the licence requires attribution — store
     attribution separately and display it. Require alt text.
8. Revocation, takedown, and termination:
   - Operator self-service revoke/takedown request; admin/legal takedown with
     reason; every transition audited. On takedown: remove/unlink the asset
     from every `MediaReference` resource, purge generated variants and CDN
     cache, make public delivery unavailable, and record time/actor. Retain
     the minimum licence/takedown record for legal evidence and financial/
     audit retention; do not keep serving the asset.
   - Agreement termination/expiry ends the blanket grant per the agreement
     (wind-down window decided in section 18); the `operator-lifecycle` worker
     unpublishes affected assets/listings at the effective date and notifies
     ops. Already-published social/print material follows the documented
     wind-down runbook (the API cannot delete external posts).
   - Independent licence expiry (stock/photographer) automatically restricts
     assets; the worker reminds before expiry and notifies owner/ops.
9. Update `PartnerAgreement` (Phase 2) to record the media grant scope summary,
   terms version/checksum, attribution rules, and post-termination wind-down,
   referenced by `MediaLicence` evidence. Changing terms creates a new version
   effective for new/updated grants; already-approved assets retain the
   version/scope they were approved under until re-consented.
10. Add permissions `mediaLicences.read`, `mediaLicences.verify`, and
    `mediaLicences.manage` (takedown/override), audit actions/resource types
    (section 14), operator/admin routes, OpenAPI entries, and a media-asset
    rights inventory/backfill report.

**Alternatives and trade-offs**

- **Blanket agreement grant only:** least friction and covers operator-owned
  media, but insufficient for third-party photographers, stock, guest content,
  per-asset term/attribution, and asset-level revocation. Recommended hybrid:
  agreement grant + per-asset attestation + separate licence records for
  exceptions and releases.
- **Per-asset signed licence:** strongest traceability but heavy onboarding
  friction for 8–15+ photos. Use attestation under the signed agreement with
  admin spot-checks; require formal licences for third parties.
- **Licence terms embedded in the agreement vs a separate versioned terms
  document referenced by it:** embedding is simplest and clearly signed, but
  changes need a new agreement; a separate versioned terms document allows
  future scope changes but needs re-acceptance evidence. MVP: embed the scope
  summary in the agreement and store terms version/checksum; allow uploaded
  custom licences for exceptions.
- **Watermarks vs tracking:** watermarks are not rights management (and heavy
  watermarks are disallowed); rely on written grants, asset records, and
  takedown. Optional light watermarks only if the operator asks and the
  reviewer approves.
- **Automatic image/AI review:** can assist with resolution, watermark, or
  face detection but cannot establish ownership; keep human review for
  releases and ownership claims. An external DAM can replace this later at
  larger volume.
- **Deletion vs archival record on takedown/termination:** stop use and remove
  public derivatives immediately, but retain minimal licence/takedown evidence
  per legal retention rather than destroying the proof. Define what survives
  as an archival/legal copy.

**Best practices and flags**

- Purpose limitation: use photos only to promote the partner's services; paid
  ads, third-party sublicensing, AI training, or resale must be separately
  opted in. Do not widen scope silently.
- Authority checks: an operator attesting ownership does not guarantee it
  (photographers often retain rights). Spot-check watermarks/credit lines,
  require photographer licences where indicated, and keep warranty/indemnity
  language in the agreement (counsel review).
- Releases and minors: identifiable people need consent; minors need guardian
  consent; park/property photography may need permits or owner permission —
  flag for counsel/ops.
- Attribution and moral rights: honour credit lines and do not remove
  copyright management information where required; store credit text and show
  it when the licence requires. Confirm Zimbabwean copyright law requirements
  with counsel.
- Cache/CDN and copies: takedown must purge derived variants and CDN caches,
  not just flip a status flag; search-engine/social copies may persist —
  document the ops follow-up.
- Immutable documents: already-issued vouchers/itineraries keep their snapshot;
  avoid hot-linking revoked assets from static PDFs where possible, or reissue/
  remove links per policy.
- Rollout: existing public media has unknown rights. Inventory/backfill licence
  status (admin-uploaded content can be recorded as platform-owned only after
  review), mark unverified assets pending, and do not abruptly hide all
  existing listing imagery without a review/backfill plan. Document the
  watermark-review criteria and sampling in an ops SOP.

**Acceptance criteria**

- Every publicly exposed listing media asset has an approved `MediaLicence`
  with grantor, scope (channels/purpose/territory/term), evidence/version, and
  releases where needed; unlicensed/pending/expired/revoked assets never appear
  in public responses or on published listings.
- Operator upload requires an attestation or separate licence evidence; admin
  can verify/reject/approve/revoke/takedown with audit; private licence/release
  documents are inaccessible publicly.
- Listing readiness enforces 8–15 approved landscape photos with resolution,
  watermark review, categories, and alt text; listing/voucher snapshots use
  only licensed approved assets.
- Takedown and termination remove assets from all references and public
  delivery, and purge derivatives/CDN; the external social/print wind-down
  runbook is documented and tested where automatable.
- Image personal-data erasure/takedown, minor/guardian release rules, channel
  scope enforcement, attribution rendering, EXIF stripping, and DSAR/retention
  interactions are covered by tests.
- Legacy media inventory/backfill exists; the agreement snapshot records the
  media licence terms version/scope; the logistics fields are on the listing
  and in the booking/voucher snapshot.

## 8. Phase 2 — Founding Partner Agreement, e-sign, and commission source of truth

**Why:** The agreement is the checklist's go-live sign-off and the contractual
source of commission, payout, media, and compliance terms. It must be
generated per operator, signed, versioned, and enforced.

**Steps**

1. Add `PartnerAgreement` model: `operator`, `template` (LegalDocument
   kind/version/checksum), generated private PDF asset, resolved merge-field
   snapshot (platform/operator legal names, effective date), `commissionRateBps`,
   payout schedule (`after_checkin` with hours delay, or `before_arrival` for
   pre-paid lodge inventory), settlement methods (USD Nostro/ZiG/EcoCash),
   term (`12` months, auto-renew, `30`-day notice), founding perks (zero
   listing/monthly fee, featured-placement window), media licence terms (scope
   per Phase 1B),
   ZTA/licence notification duty, termination/honoured-bookings terms,
   governing law, status (`draft`, `sent`, `signed`, `active`, `terminated`,
   `superseded`), signature evidence, countersign evidence, timestamps, and
   termination effective date.
2. Generate drafts from the currently published template plus operator data and
   `PlatformSettings`; validate required merge fields first (commission,
   payout, contacts, legal names). The commission rate lives here as the
   contract's source of truth; bookings snapshot it from the active agreement.
   Founding-partner flags/expiry (six-month featured placement) are stored.
3. Implement signing:
   - Operator owner views the current draft, confirms details, and accepts with
     an authenticated session plus typed name and an OTP/second-factor
     verification (email/WhatsApp code using existing token/notification
     infrastructure). Record document version, checksum, signer identity,
     timestamp, verification method, and minimal evidence.
   - Authorised platform administrator countersigns from the admin API. Only
     when both signatures exist does the agreement become `active` (effective
     date). The final PDF is stored privately and its hash recorded.
   - Operator signature endpoints and admin countersign/terminate endpoints are
     added with permissions `agreements.read` / `agreements.manage` and audit
     events.
4. Make go-live depend on an active agreement for the operator's current term
   (in addition to Phase 1 readiness). On suspension/termination, unpublish the
   listing at the effective date while leaving confirmed/paid bookings
   honoured; prevent new bookings.
5. Worker lifecycle: reminders before term end, auto-renew per the contract
   unless a termination notice was recorded within the notice window, and
   termination effective-date handling. Each renewal/termination writes a new
   auditable state record; never silently alter a signed agreement.
6. Provide an admin/support path for an uploaded wet-ink scan as a fallback,
   with verification and an audit trail.

**Alternatives and trade-offs**

- **In-app OTP-backed acceptance (recommended MVP)** versus an external
  e-signature provider: the former needs no new vendor but its evidentiary
  strength depends on counsel's view and robust identity/verification records;
  the latter adds cost, a data processor, and cross-border transfer review but
  stronger signature evidence and workflow. Design the agreement service so a
  provider can be added later.
- **Wet-ink upload only:** simple and familiar, but slower onboarding and harder
  to verify authenticity; keep as fallback.
- **WhatsApp as signing channel:** the agreement accepts WhatsApp for
  termination *notice*, not necessarily for signing; do not treat a chat "yes"
  as a signature evidence mechanism without counsel approval.

**Best practices and flags**

- Signature evidence: authenticated account, OTP verification, document
  version/checksum, typed name, server timestamp, and retained final PDF hash.
  Do not store raw identity documents in the signature record.
- Hash and pin the template version; a later template edit must not change an
  active agreement.
- Commission only on confirmed, paid bookings (no fee on unanswered or declined
  inquiries), per the agreement. Define integer rounding and test it.
- Auto-renew is a consequential legal state change: notify both parties before
  term end and record the renewal decision; avoid silent regeneration when the
  contract's notice conditions are unmet. Confirm wording with counsel.
- Termination notices specify email or WhatsApp; record channel, sender,
  timestamp, and effective date; ensure confirmed bookings are honoured.
- Resolve the `[10% / 12%]` and payout placeholder decisions before publishing
  the template (section 18).

**Acceptance criteria**

- Agreement draft generation fills all placeholders; publish validation blocks
  unresolved or missing terms.
- Sign + countersign produces an active immutable agreement with stored PDF
  hash; status transitions and authorisation are tested and audited.
- Listings cannot go live without an active agreement; termination/expiry
  unpublishes listings while preserving existing bookings.
- Renewal/termination workers are idempotent, leased, and cover reminder
  windows; agreement versions and signed PDFs remain retrievable for dispute/
  retention purposes.

## 9. Phase 3 — Rate plans, mandatory fees, policies, and deposits

**Why:** The checklist's no-hidden-costs rule, season/resident pricing, and
cancellation terms must be structured data that listing display, booking
snapshots, and refunds all use — not free-text notes.

**Steps**

1. Add `RatePlan`: listing/operator reference, season (`high`/`low` or explicit
   date range), `effectiveFrom`/`effectiveUntil` (half-open), currency, rack
   rate (public) and net/STO rate in minor units, resident category
   (`international`, `sadc`, `local`), active flag. Validate rates ≥ 0,
   net ≤ rack where parity/margin protection is required, supported currency,
   no overlapping active plans for the same listing/season/resident, and
   deterministic resolution for a booking date + residency. Commission comes
   from the active agreement (or an explicit contractual override if one
   exists).
2. Add `ExtraFee` (mandatory fee line item): listing/operator, type
   (`zimparks`, `community_levy`, `boat_landing`, `fuel_surcharge`, `other`),
   label, amount in minor units, currency, unit (`per_person`, `per_booking`,
   `per_night`), `mandatory`, collection (`prepaid` or `pay_at_gate`),
   refundable flag, disclosure text, effective dates, active. Listing and
   booking responses must disclose every mandatory fee; readiness/validation
   rejects a listing with undisclosed mandatory charges.
3. Add versioned `CancellationPolicy`: tiers with explicit notice windows and
   outcomes (refund percentage, full-minus-processing-fee, non-refundable,
   credit-note option), processing-fee percent/value, operator-cancellation
   rules (relocation or full refund including processing fees), force-majeure
   rules (fee-free reschedule window/credit), and rules for third-party
   non-refundable fees. A listing references its current policy version; the
   booking snapshots the version and resolved values at creation. Resolve the
   boundary ambiguity at 14/30 days explicitly (section 18) and test the exact
   boundary timestamps in CAT.
4. Model deposit policy: deposit percent (validate 30–50 where the published
   terms apply), balance-due days before arrival (14–30), 100%-due threshold
   (14 days), and integration with the existing `DepositSchedule` service.
   Keep legacy config defaults as fallback only for old records.
5. Extend booking creation to resolve and snapshot: rate plan, fee line items
   (prepaid vs pay-at-gate), cancellation policy version, deposit schedule,
   commission bps, and policy acceptances. Do not trust client-supplied prices,
   fees, operator, or policy versions. Add operator-facing endpoints to manage
   rates/fees/policies and admin visibility; add audit actions.

**Alternatives and trade-offs**

- **Keep single `Tour.price` and overlay seasons/residency:** less modeling, but
  cannot represent the contract's STO/rack and resident tiers. Recommended:
  rate plans with legacy fallback.
- **Cancellation tiers in code/config:** faster, but the Terms say exact terms
  vary by lodge/peak season, so a versioned policy record is required.
  An admin-override path already exists conceptually via `Refund.overridePolicy`;
  keep overrides audited and exceptional.
- **Day counting:** "more than 30 days / 15–30 days / less than 14 days" can be
  implemented as calendar-day floors in CAT or exact elapsed hours. Pick one
  definition, document it in the published policy, and share the helper between
  display and refund calculation. Avoid two interpretations.
- **Fees collected by platform vs at gate:** the Terms say statutory fee
  changes after booking are paid directly at the gate/operator. Model
  `pay_at_gate` fees as disclosed but not platform-collected; collect only
  `prepaid` fees and snapshot them. Confirm this split with the business.

**Best practices and flags**

- Validate fee math and rounding in minor units; compute per-unit fees
  deterministically and store the exact snapshot on the booking.
- Prevent overlapping/ambiguous rate plans and policies; use unique/partial
  indexes and deterministic sorting, and test resolution at boundaries.
- Backward compatibility: existing tours without rate plans/policies must keep
  working and keep their existing single-threshold refund behavior until
  migrated. Do not retroactively apply new commission/refund terms to old
  bookings. Consider a rollout flag and an explicit backfill for existing
  inventory rather than silently hiding all unverified existing tours.
- A published partner agreement references the operator's obligations (rate
  parity, fee disclosure); the policy/rate data should let staff check
  compliance, not just display it.

**Acceptance criteria**

- Operators can set rate plans, fees, deposit, and cancellation policy;
  validation rejects overlaps, invalid rates, undisclosed mandatory fees, and
  unsupported currencies.
- Bookings snapshot resolved plan/fees/policy/deposit and use them for totals
  and later refunds; legacy bookings keep legacy behavior.
- Public listing responses disclose all mandatory charges and show currency
  correctly; tests cover resident categories, seasons, per-unit fees, and
  boundary dates.

## 10. Phase 4 — Guest snapshot, booking reference, and offline voucher

**Why:** The voucher template is the traveler's proof of purchase and the
operator's service instruction. It must be generated from the booking snapshot,
be printable/offline-readable, and never change silently after issue.

**Steps**

1. Add a `Counter` model for human-readable references in the
   `ZIM-YYYY-NNNN` format, using atomic `$inc` per year. Store a unique
   `reference` on `Booking`; backfill existing bookings idempotently in creation
   order. Accept gaps in a monotonic sequence; never reuse a reference.
2. Extend booking creation/validation with a guest snapshot: lead guest name,
   adults and children with ages, contact phone/email, dietary/special requests
   (marked sensitive), and guardian attestation where minors are included.
   Server resolves and snapshots operator/listing details: operator name and
   ZTA registration number (only where verified), on-site contact, service/
   package description, check-in/out dates and times in CAT, exact address/GPS,
   road-access note, and support contacts. Do not accept these fields from the
   client as authoritative.
3. Snapshot the financial summary at confirmation: base total, mandatory fees
   (pre-paid vs due at gate), total booking value, deposit paid with
   method/reference, balance and due date, currency. Snapshot the accepted
   cancellation tier and policy version, and policy acceptance versions.
4. Add `voucher.service.js` to build the voucher from the immutable booking
   snapshot plus the versioned park-fee notice, render HTML and a PDF, and
   record `{ issuedAt, version, templateVersion, checksum, shareTokenHash? }`.
   PDF generation options:
   - **Recommended:** programmatic renderer (for example PDFKit) from
     allow-listed snapshot fields. Lightweight, deterministic, no headless
     browser or remote fetches. Build the layout in code and test text
     extraction.
   - Headless Chromium HTML→PDF: easy template reuse but heavy dependency,
     sandbox/resource concerns; a separate render service would be needed.
   - Client-side print/save-as-PDF: no server PDF, weak offline guarantee.
   Escape all user data; never render raw user HTML or fetch arbitrary URLs.
5. Endpoints: `GET /v1/bookings/:id/voucher` (owner/authorised admin) and a
   revocable, high-entropy share link for the traveler, following the
   invoice-share-link pattern (`hashOpaqueToken`, expiry, revoke, audit).
   Trigger issuance when payment clears/booking is confirmed via the outbox
   with a dedupe key; retry rendering failure without rolling back payment
   state. Extend email delivery to support a link and, where the provider
   supports it, an attachment. Keep the voucher accessible offline once issued
   (downloadable PDF; link expiry balancing convenience and PII exposure).
6. Add a `booking.voucher` notification type/template (email and link; WhatsApp
   media/document only if the provider implementation is extended) and tests
   for escaping, snapshot immutability, versioning, and share-link security.
7. Park-fee notice: use the versioned `park_fee_notice` document from Phase 0
   and snapshot it on the voucher. Include the template's payment tip and the
   distinction between pre-paid fees and fees payable directly at the gate.

**Alternatives and trade-offs**

- **Store rendered PDFs vs regenerate from snapshot:** storing PDFs increases
  PII storage/retention obligations; regenerating avoids storage but depends on
  renderer/template stability. Recommended: persist the immutable snapshot +
  template/renderer version/hash; generate on demand, and optionally cache
  encrypted output with the same retention as booking data. Never regenerate
  from mutable operator/listing fields.
- **Voucher link vs attachment:** attachment is convenient offline but larger
  in the outbox/provider and more PII exposure; a secure, revocable link plus
  downloadable PDF is the pragmatic default. Attach when provider support and
  size allow, and confirm Mailtrap/SMTP attachment behavior in staging.
- **Reference format:** sequential counter gives the template's friendly
  reference but gaps are (correctly) possible after failed writes; a random
  code avoids coordination but is less readable. Counter is recommended with a
  unique index and gap tolerance.

**Best practices and flags**

- PII on the voucher: share only what the operator needs; treat dietary,
  accessibility, and passport/ID fields as sensitive. Do not include passport/
  ID numbers unless a park/permit requirement explicitly demands them, and then
  only where necessary with retention matching the privacy notice.
- Ensure the ZTA "verified" header/label matches derived verification state; the
  header text and statutory notices are legal content that counsel should
  approve.
- Payment status wording must match actual payment state (deposit paid vs paid
  in full) and reflect the balance calculation; test deposits, partial
  payments, gift-card/promo adjustments, and refunds.
- Do not make booking confirmation depend on PDF rendering; payment state and
  voucher issuance are separate retryable steps with visible failure states.

**Acceptance criteria**

- Booking confirmation produces a unique reference and an immutable voucher
  snapshot; the PDF contains all template sections with correct CAT times,
  currency amounts, operator/ZTA data only when verified, fees split correctly,
  balance/due date, and cancellation tier.
- Voucher is accessible to the owner and via a revocable share link; expired/
  revoked links fail; unauthorised access fails; issued snapshots do not change
  when operator/listing/policy data later changes.
- Park fee notice updates affect only vouchers issued after the new published
  version; tests cover pre-existing booking data and legacy bookings.
- PDF generation is deterministic and escaped; dependency review and tests are
  included.

## 11. Phase 5 — Tiered cancellations, refunds, credit notes, commission, and payouts

**Why:** The Terms require tiered notice-window refunds, operator-cancellation
protections, force majeure, third-party non-refundable fees, and original-method
refunds — while the agreement defines commission and payout timing. The current
single-threshold policy and ledger-availability-only payouts cannot express or
enforce this.

**Steps**

1. Add `cancellationPolicy.service.js` to resolve the tier from the booking's
   policy snapshot using the server receipt timestamp in UTC/CAT. Compute:
   refundable basis from **amount actually paid and not already refunded/
   credited** (not total booking value; account for deposits, partial payments,
   promo/gift-card adjustments, prior refunds, dispute holds, and currency),
   processing fees (subject to override), third-party non-refundable fee
   exclusions, and the resulting refund/credit. Respect the existing cap
   (`refundAllocatedMinor` / `disputeHoldMinor`) and ledger invariants.
   Replace the legacy threshold calculation behind a compatibility branch for
   old booking snapshots.
2. Add a `CancellationRequest` (or equivalent booking sub-record): booking,
   channel (`web`, `support`, `whatsapp`, `admin`), receivedAt (server time),
   requester, reason, applied tier/policy snapshot, computed refundable basis,
   processing fee, amount due, credit-note option/expiry, third-party
   non-refundable items, status (`pending`, `approved`, `processed`,
   `rejected`, `cancelled`), idempotency key. Written requests via email/
   WhatsApp route through existing support intake with booking-reference
   verification; the receipt timestamp drives the policy window. Admin can
   override with reason and audit (`Refund.overridePolicy` model already
   recognises overrides).
3. Extend the refund flow: execute refunds through the existing
   `paymentService`/refund provider to the original method, maintain ledger
   entries, emit refund notifications, and surface the 7–14 business-day
   expectation. Offer a date-change credit where the policy allows; reuse
   `CreditNote` if it fits the invoice model, otherwise introduce an explicitly
   named travel credit with expiry and redemption rules (decision in section
   17; do not silently overload invoice credit notes).
4. Operator cancellations: implement a support-assisted path that either
   relocates to an equal-or-higher standard option (record the replacement) or
   refunds 100% of funds paid including processing fees. Force majeure: an
   admin-recorded event reason offers fee-free rescheduling/credit or a fair
   refund based on recoverable costs; require approval and audit.
5. Commission and payout accounting:
   - Add commission accrual/adjustment to the ledger (new type/account names
     declared once; entries immutable and idempotent, dedupe keys such as
     `commission:<bookingId>` and adjustment keys). Commission is earned only on
     confirmed, paid bookings per the agreement; retain/adjust it according to
     the cancellation terms (for example commission on non-refundable retained
     funds) and reverse/don't accrue on full operator-cancellation refunds.
   - Extend payout availability/holds to respect the agreement's release
     schedule: for example after check-in/service completion with a 48-hour
     delay, or 7 days before arrival for pre-paid lodge inventory. A payout is
     eligible only when its ledger balance is available and the hold has
     released. Record hold/release events and expose them in payout and ledger
     responses.
   - Operator net payout reflects gross booking value minus commission and any
     agreed gateway fee, matching the agreement and the ledger; extend
     financial-integrity checks and reconciliation to cover commission,
     holds/releases, and negative balances (for example after a post-payout
     refund, require recovery or a reserving rule).
6. Notifications and documents: cancellation/refund confirmation templates,
   credit-note terms, updated balance/due dates, and audit actions for requests,
   tier application, overrides, commission accrual/adjustments, and payout
   holds/releases.
7. Tests and invariants: boundary timestamps around 14/30 days (in CAT),
   leap days, cancellation at exactly policy boundaries, refunds after partial
   payments, gift cards/promos, prior refunds, disputes, operator/force-majeure
   paths, idempotent retries, concurrent cancellation/refund, multi-currency
   separation, rounding, and ledger reconciliation.

**Alternatives and trade-offs**

- **Commission at payout time vs accrual at payment confirmation:** at-payout
  calculation is simpler but makes availability/reserves invisible and risks
  overpaying operators before a cancellation. Recommended: accrue ledger
  entries at payment/booking events with idempotent adjustments; keeps payout
  availability truthful and lets the existing integrity report verify it.
- **Single-threshold refunds with manual exceptions:** less work but cannot
  honor the published tiered terms or per-lodge policies; manual exceptions
  stay as audited overrides only.
- **Credit note models:** the existing `CreditNote` is invoice-centric; a
  travel credit for date changes may be a better domain fit. Decide before
  implementation; if reusing, document how expiry and partial redemption work.
- **Relocation marketplace automation:** out of scope; support-assisted
  relocation is sufficient and avoids complex inventory swaps.

**Best practices and flags**

- Define and document the calculation order: paid basis → non-refundable
  third-party fees → percentage tier → processing fee → prior refunds/credits
  → cap/dispute hold. Write table-driven tests for every tier and currency.
- Rounding: use integer math with an explicit round-half-up policy per
  deduction; never let rounding create negative refunds or exceed paid amounts.
- The cancellation timestamp is the server's receipt timestamp; enforce CAT
  business rules and prevent backdated/edited timestamps. Do not let a support
  agent's later action move a request into a better tier without an audited
  override.
- Verify TOS wording gaps with counsel: the 14/15-day boundary, whether
  processing fees apply to the full paid amount or refunded amount, and credit
  note validity. Commission on retained funds requires consistent ledger and
  contract handling.
- Payout holds can create operator cash-flow questions; surface expected
  release dates in operator statements and document the policy.
- Keep existing refund reconciliation/idempotency strong; a failed provider
  refund must not duplicate or lose the ledger movement.

**Acceptance criteria**

- Cancellation requests are recorded with authoritative receipt timestamps and
  produce the correct tier, refundable basis, fee exclusions, and refund/credit
  as per the published policy and listing policy snapshot.
- Operator-cancel and force-majeure paths produce full-refund/reschedule flows
  with approvals and audit; overrides are visible and reasoned.
- Ledger, payout availability, and financial integrity reflect commission,
  holds/releases, and refunds without negative available balances; idempotent
  retries and concurrency tests pass.
- Old bookings retain legacy behavior; new policies apply only prospectively;
  currency separation and rounding tests pass.

## 12. Phase 6 — Inquiries, WhatsApp inbound, privacy retention, and subject rights

**Why:** The privacy policy covers WhatsApp/quote inquiries, sensitive trip
details, and guest data that have no dedicated model or retention path today.
The Terms also rely on written cancel/support requests over email/WhatsApp.

**Steps**

1. Add an `Inquiry`/`QuoteRequest` model: contact name/phone/email, channel
   (`web`, `whatsapp`, `email`), listing/operator context, message content,
   status, assignment, timestamps (`receivedAt`, `operatorNotifiedAt`,
   `firstResponseAt`), consent/opt-out, retention expiry, and SLA fields. Add
   public intake endpoint and a verified inbound WhatsApp webhook:
   - Meta Cloud API verification handshake and `X-Hub-Signature-256` signature
     validation against the raw body (follow the existing payment webhook raw
     body pattern), replay protection, idempotency on provider message id,
     rate limiting, and safe handling of unexpected payloads.
   - Do not let inbound messages mutate bookings, refunds, or verification
     state; route them to inquiry/support records and human workflows.
   - Link inquiries to support tickets when they become service issues.
2. Notification/consent: add operator lead alerts and inquiry confirmation
   templates; keep marketing purposes opt-in via existing consent records.
   Transactional inquiry/booking messages remain allowed per the privacy
   notice; define opt-out behavior for inquiry follow-ups and honor it,
   including after the 12-month retention window.
3. Add retention configuration and a scheduled `privacy-retention` worker
   (idempotent, batched, leased, audited):
   - Unconverted inquiries/WhatsApp quote data: delete or anonymize after
     `INQUIRY_RETENTION_DAYS` (policy value: 12 months; confirm start point).
   - Passport/ID copies and sensitive dietary/accessibility notes: delete/purge
     promptly after trip end (policy value: 30–90 days; choose and configure),
     unless a documented legal hold/retention basis applies.
   - Completed bookings/invoices/financial records: retain for the accounting/
     tax period (policy says 6–7 years; configure the chosen value) and never
     purge financial/ledger records that support tax/audit obligations.
   - Operator evidence documents/agreements: define retention and legal hold
     alongside contract and financial retention; remove rejected/superseded
     documents per policy.
   - Prefer worker-based selective deletion/field anonymization over TTL indexes
     for records needing legal holds, audit counts, or partial anonymization;
     TTL is acceptable only for low-risk ephemeral data.
4. Extend privacy subject rights:
   - Add `correction` request type alongside `access`/`erasure`.
   - Support verified guest/WhatsApp subjects without an account through a
     rate-limited verification flow (email/phone OTP or support-mediated
     identity verification) that does not enumerate accounts and returns only
     that subject's data. Keep staff tools and audit for decisions.
   - Extend DSAR access export and erasure/purge to the new models (inquiries,
     guest snapshots, sensitive notes, operator docs where the subject is the
     individual) with deliberate allow-lists; retain records where financial/
     legal obligations apply and record the exception.
   - Ensure retention and DSAR flows respect legal holds and contradictory
     obligations (for example audit retention, invoices), and document the
     basis for rejection/partial fulfillment.
5. Minors: record guardian attestation/consent when children are included;
   store child names/ages only as needed for the booking and apply the sensitive
   data retention rules.
6. Operational compliance: write/update the breach-notification runbook with
   detection-to-notification timers (policy: POTRAZ within 24 hours, affected
   individuals within 72 hours where high risk), notification templates,
   evidence logging, and an internal incident record (model or tracked
   runbook); establish DPAs/vendor register for processors (cloud hosting,
   WhatsApp/Meta, Cloudinary, Stripe, Paynow, Mailtrap, observability) and
   cross-border transfer safeguards. Review logging/tracing/error reporting
   for PII scrubbing.
7. Serve the privacy notice and terms through the Phase 0 registry; update
   [PRIVACY.md](./PRIVACY.md), [OPERATIONS.md](./OPERATIONS.md), and retention
   tables to match the configured values.

**Alternatives and trade-offs**

- **Reuse support tickets for inquiries:** avoids a model but loses listing/
  operator context, lead SLA tracking, and the inquiry-specific retention
  lifecycle. Recommend a separate model linked to support where needed.
- **TTL-only retention:** simple but cannot hold legal disputes or anonymize
  selectively; use TTL only for ephemeral data and a worker for PII classes.
- **Manual DSAR handling for guests:** less code but does not scale and weakens
  evidence/consistency. Build the verification path with staff oversight.
- **Storing WhatsApp message history wholesale:** convenient but conflicts
  with data minimisation; keep only what is necessary for the inquiry/booking
  and apply the 12-month/30–90-day rules.

**Best practices and flags**

- Inbound webhooks are unauthenticated endpoints until signature verification;
  verify raw bodies, reject replays, never trust message content as authority,
  and rate-limit.
- Do not log full message contents, passport numbers, dietary/health notes, or
  bank details; scrub traces/Sentry/OTel data. Audit metadata stays non-PII.
- Identity verification for DSAR must avoid account/content enumeration and
  must be rate-limited; record the verification method and decision.
- Confirm the statutory citations, breach timelines, controller registration/
  DPO obligations, and processor agreements with Zimbabwean counsel; the
  policy text is a template, not legal advice.
- Cloud hosting/processors may transfer data outside Zimbabwe; document
  contractual safeguards and disclose cross-border transfers as the policy
  requires.

**Acceptance criteria**

- Web/WhatsApp inquiries are captured, verified, routed with operator context,
  and rate-limited; webhook spoof/replay attempts are rejected; tests cover
  signature, idempotency, and malformed payloads.
- Retention job deletes/anonymizes the configured classes at the right time,
  respects legal holds, never breaks financial records, and records runs/
  counts in heartbeats/audit.
- DSAR access/correction/erasure works for both account holders and verified
  guests, with allow-listed exports, proper auth, and documented exceptions;
  tests cover cross-subject access failures.
- Privacy/terms pages serve the published version; retention values are
  configured, documented, and consistent with [PRIVACY.md](./PRIVACY.md).

## 13. Phase 7 — Operator lead alerts, SLA tracking, and test-lead gate

**Why:** The checklist requires a confirmed primary WhatsApp + backup email,
a response SLA, and a successful dummy lead before publishing. The outbox
already supports WhatsApp/email delivery and retries.

**Steps**

1. Add operator notification recipients: use the operator primary WhatsApp and
   backup email as `Notification.recipient` (user optional), with new
   notification types/templates (`operator.lead_alert`, `operator.test_alert`,
   `operator.document_expiring`, `operator.agreement_expiring`, and related
   booking alerts), dedupe keys (`lead:<inquiryId>:whatsapp`), and retry/backoff
   from the existing outbox. Contractual/business alerts set
   `respectPreferences: false`; do not reuse traveller marketing consent for
   them. Record consent/notice expectations for operator contacts at onboarding.
2. Lead alert flow: when an inquiry is created for a live operator, enqueue
   WhatsApp to the primary number and email to the backup address with the
   structured details (dates, group size, package/tier) and a reference. Record
   notification references on the inquiry; failures remain visible in the
   outbox and can trigger an ops fallback. Do not block inquiry creation on
   message delivery.
3. SLA tracking: compute the response due time from the published business-hours
   calendar in `Africa/Harare` (the checklist says under 4 hours during business
   hours CAT; the agreement says 4 business hours — pick one definition in
   PlatformSettings and document it). Record `firstResponseAt` from an operator
   reply (verified inbound WhatsApp match) or staff-recorded confirmation;
   calculate breach for operational visibility and notify ops. Do not
   auto-suspend or penalize solely on SLA breaches unless the business decides
   to; the contract's remedy is a separate decision.
4. Test-lead gate: `POST /v1/operators/me/test-lead` sends a dummy lead to the
   primary WhatsApp and backup email, records delivery/receipt/reply or an
   explicit operator/staff confirmation, and stores the result with timestamp,
   channel, tester, and version. Add admin visibility/override with reason.
   Include passing test-lead in `operatorReadiness` before first go-live;
   decide re-test cadence (for example after contact number changes or
   periodically) and document it.
5. If WhatsApp media/documents are needed for vouchers, extend the provider with
   document messages (template approval, size limits, 24-hour customer-service
   window considerations). Otherwise send a secure link.
6. Tests: outbox retries/idempotency, recipient selection, business-hours
   computation including holidays/weekends, SLA timestamp ordering, webhook
   inbound matching, readiness gating, and admin override/audit.

**Alternatives and trade-offs**

- **Manual ops verification (checkbox) vs automated webhook/reply evidence:**
  manual is fast but weak; automated reply/delivery evidence is stronger but
  depends on WhatsApp webhook availability. Recommended: automated evidence
  with staff override and audit.
- **Meta WhatsApp Cloud API vs another provider:** the existing provider is
  Meta Graph API text; keeping it avoids new vendors, but template approval,
  pricing, and recipient opt-in need operational ownership. Backup email
  ensures continuity.
- **Hard go-live block vs warning on test failure:** a block matches the
  checklist; allow an admin override only with reason and expiry to avoid
  deadlocks.

**Best practices and flags**

- Provider deliverability is not proof a human read the message; record what is
  actually evidenced (delivery/read status vs explicit reply). Don't overstate
  SLA compliance from delivery alone.
- Don't put sensitive guest data in alert text beyond what the operator needs;
  prefer a reference plus secure link for full details.
- Business-hours holidays are operational configuration; publish the calendar
  or define how holidays are handled. Keep the contract/SLA wording consistent
  across policy, agreement, and alerts.
- Phone numbers are personal data; restrict notification listing access,
  mask in admin lists, and apply retention.
- Test alerts to real numbers need operator consent; obtain contact details as
  part of onboarding and allow changing them with re-verification.

**Acceptance criteria**

- Operator lead alerts are queued and retried via the outbox to primary
  WhatsApp and backup email with dedupe/idempotency; failures are observable.
- SLA due times are computed from the configured business calendar; first
  responses and breaches are tracked; no booking/inquiry creation is blocked
  by alert failures.
- Test-lead result is recorded, included in readiness, and required for first
  go-live; admin override is audited and time-bounded.
- Templates pass review; recipient privacy and opt-out rules are tested.

## 14. Cross-phase registers

### 14.1 Permissions (add to [permissions.js](../src/config/permissions.js))

Suggested keys, grouped consistently with the existing catalogue:

- Operations: `operators.read` (view operator records, masked),
  `operators.verify` (decide documents/operator verification),
  `operators.manage` (suspend/reinstate, overrides), `agreements.read`,
  `agreements.manage`, `inquiries.read`, `inquiries.manage`.
- Content/legal: `legal.read` (admin version history), `legal.publish`.
- Content/media: `mediaLicences.read`, `mediaLicences.verify`,
  `mediaLicences.manage` (revoke/takedown/override).

Existing `payouts.read`, `privacy.read`/`privacy.manage`, `media.*`, and
`accounting.read` cover adjacent areas; review whether payout/commission
overrides need a dedicated finance permission. Built-in admin receives all
catalogue permissions through [roles.js](../src/config/roles.js); legacy route
rights remain unchanged.

### 14.2 Audit actions and resource types

Add to [audit.js](../src/config/audit.js) before writers use them. Suggested:

- `operator.created`, `operator.updated`, `operator.submitted`,
  `operator.approved`, `operator.rejected`, `operator.suspended`,
  `operator.reinstated`, `operator.document_uploaded`,
  `operator.document_verified`, `operator.document_rejected`,
  `operator.expiry_paused`, `operator.override_recorded`.
- `agreement.created`, `agreement.sent`, `agreement.signed`,
  `agreement.counter_signed`, `agreement.renewed`, `agreement.terminated`.
- `legal_document.published`, `legal_document.retired`.
- `booking.voucher_issued`, `booking.voucher_share_created`,
  `booking.voucher_share_revoked`, `booking.cancellation_requested`,
  `booking.refund_tier_applied`, `booking.refund_override_recorded`.
- `payout.hold_applied`, `payout.hold_released`, `commission.accrued`,
  `commission.adjusted`.
- `inquiry.created`, `inquiry.lead_alert_sent`, `inquiry.first_response`,
  `operator.test_lead_passed`, `operator.test_lead_failed`.
- `media_licence.granted`, `media_licence.updated`, `media_licence.verified`,
  `media_licence.rejected`, `media_licence.revoked`,
  `media_asset.licence_verified`, `media_asset.licence_rejected`,
  `media_asset.takedown`.

Resource types to add: `operator`, `operator_document`, `partner_agreement`,
`legal_document`, `inquiry`, `voucher_share_link` (alongside existing
`booking`, `payout`, `refund`, `notification`, `media_asset`, etc.), plus
`media_licence`. Audit metadata must not contain PII values (ids/field names
only).

### 14.3 Scheduled jobs (add to [jobs.service.js](../src/services/jobs.service.js) and [workerJobs.service.js](../src/services/workerJobs.service.js))

- `operator-lifecycle` (daily): document expiry reminders/auto-pause, badge
  invalidation, agreement renewal/termination reminders and effective-date
  processing, featured-placement expiry, media licence expiry/takedown
  propagation.
- `privacy-retention` (daily): inquiry and post-trip sensitive-data retention,
  legal-hold checks, bounded batches, audited counts.
- `lead-sla` (for example every 15 minutes): compute/notify SLA breaches and
  reminder escalations without mutating contracts unexpectedly.
- `payout-release` (for example hourly): release holds whose eligibility time
  has passed and notify operators; idempotent ledger/payout handling.

All jobs use existing leases, locks, heartbeats, bounded batches, and
`run-worker --job` support; document them in [OPERATIONS.md](./OPERATIONS.md)
and monitoring/SLOs.

### 14.4 Configuration (update [config.js](../src/config/config.js), `.env.example`, [CONFIGURATION.md](./CONFIGURATION.md))

Add validated settings with documented defaults for retention
(`INQUIRY_RETENTION_DAYS`, `SENSITIVE_TRIP_DATA_RETENTION_DAYS`,
`FINANCIAL_RECORD_RETENTION_YEARS`), reminder lead times, evidence storage
provider/credentials (secret-managed), WhatsApp webhook verify token/secret,
feature flags for staged rollout (for example listing gating and commission),
PDF renderer/template version settings, and media minimums (photo
count/resolution, permitted channels/attribution defaults). Do not put secrets
in `PlatformSettings`.

### 14.5 API surface (final paths/payloads captured in OpenAPI and API.md)

Illustrative routes to be confirmed during implementation:

- Public: `GET /v1/legal`, `GET /v1/legal/:kind`; inquiry intake;
  `POST /v1/webhooks/whatsapp`.
- Operator self-service: `GET/PUT /v1/operators/me`, readiness, document
  upload/list, submit, agreement view/accept, rates/fees/policies, test-lead,
  listing media upload/licence status/attestation, listing logistics edits,
  licence takedown/revoke requests.
- Admin: operators list/detail, document verify/reject, approve/reject/
  suspend/reinstate, overrides; legal version list/publish/retire; agreement
  countersign/terminate; media licence verify/reject/revoke/takedown; existing
  guide admin routes remain.
- Bookings: voucher fetch/share/revoke, cancellation request, refund/credit
  status; booking creation/validation extensions.
- Privacy: guest verification/DSAR endpoints; existing consent and DSAR routes
  extended for correction.

## 15. Data migration, rollout, and compatibility

- **Legacy guide/operator profiles:** inventory `GuideProfile` records with
  `profileType: 'operator'`; do not automatically grant the new badge. Import
  records as unverified/draft and require evidence (or map verified ZTA
  evidence after staff review). Keep the guide directory working.
- **Existing tours/listings:** existing `Tour` records have no operator owner.
  Choose an ownership/backfill plan (claim flow or admin assignment) and keep
  them visible behind a rollout flag until assigned and verified; do not
  unexpectedly delist all existing inventory at deploy.
- **Existing bookings:** keep legacy cancellation/price snapshots; backfill
  references idempotently; issue vouchers on demand for already-paid bookings
  only if desired; never retroactively apply commission, fees, or new policy
  tiers.
- **Existing media:** inventory current `MediaAsset`/`MediaReference` usage;
  assets have no grantor/scope evidence today. Backfill platform-owned/admin
  uploads only after review, mark unverified listings' assets pending with a
  transition plan, and avoid abruptly hiding all existing imagery.
- **Rollout:** ship backend phases behind feature flags when they change
  public visibility or pricing; run dry-run migrations (`--dry-run`), build
  indexes before enabling queries, and verify with staging smoke tests. Use
  the repository's CI (`yarn lint`, `yarn test`, OpenAPI/SDK drift checks,
  `yarn audit:prod`) and add migration verification.
- **Compatibility:** new API fields are additive; existing clients keep
  working; legacy policy adapter is isolated and tested; removed/changed enum
  values follow the append-only audit/type conventions where applicable.

## 16. Testing and verification strategy

- **Unit:** sector requirements/readiness; expiry/date boundaries; policy tier
  resolution in CAT; money rounding, commission, refund basis and exclusions;
  placeholder rendering; voucher snapshot building/escaping; share-token
  hashing; business-hours/SLA calculation; webhook signature verification.
- **Integration:** operator lifecycle and authorisation matrix; private
  document access; public listing/badge gating; stale policy acceptance;
  voucher issue/share/revoke immutability; cancellation/refund/credit flows
  with deposits, promos, gift cards, partial payments, disputes, and operator/
  force-majeure paths; ledger/commission/payout holds; retention purge and
  legal holds; guest DSAR/correction; inquiry/lead alerts/outbox retries.
- **Financial integrity:** extend
  [financialIntegrity.service.js](../src/services/financialIntegrity.service.js)
  and its checks for commission entries, cancellations/refunds, holds/releases,
  operator payable, and no negative availability.
- **Security:** IDOR/ownership across all new routes; sensitive fields absent
  from public/list DTOs; private storage/signed URL expiry; upload type/size/
  content validation; webhook raw-body verification/replay; rate limits on
  public inquiry/DSAR verification; PII scrubbing in logs/traces.
- **Media rights:** licence state machine and scope/channel/term enforcement;
  takedown across all `MediaReference` resources and CDN/derivative purge;
  release/consent and DSAR interaction on images of people; photo
  count/orientation/resolution/watermark gating; attribution rendering; EXIF
  stripping; public DTOs never expose licence/release documents.
- **Contract/documentation:** regenerate OpenAPI and SDK (`yarn
  openapi:generate`, `yarn sdk:generate`, `yarn sdk:typecheck`); update
  [API.md](./API.md); keep enum/state/registry tests aligned with the source
  registries.
- **Operational validation:** staging run of the full checklist for a test
  operator (verified docs, signed agreement, rate/fee/policy data, test lead,
  voucher PDF, cancellation/refund, retention job), plus real-provider checks
  for WhatsApp/email/PDF delivery. Counsel and DPO sign-off are release gates
  for published legal content and privacy practices.

## 17. Documentation deliverables

- This plan's status updated as phases land; links from [README.md](../README.md)
  and related docs once the first phase ships.
- [API.md](./API.md), `docs/openapi.json`, `src/docs/*.yml`, and `sdk/`
  regenerated per phase.
- [PRIVACY.md](./PRIVACY.md): new data classes (inquiries, WhatsApp messages,
  guest snapshots, sensitive notes, operator evidence), retention config,
  processor list, DSAR flows, breach runbook.
- [OPERATIONS.md](./OPERATIONS.md): new jobs, expiry/renewal runbooks, lead
  SLA handling, test-lead/override procedures, breach notification, legal
  holds, retention job escalation, e-sign/agreement procedures.
- Media licensing SOP: watermark criteria, release/consent handling, takedown
  and social/print wind-down runbook, rights inventory/backfill, attribution
  display.
- [CONFIGURATION.md](./CONFIGURATION.md) and `.env.example`: validated new
  settings. [ARCHITECTURE.md](./ARCHITECTURE.md): data model/services.
- Version-controlled legal seed content under `docs/legal/` (reviewed by
  counsel before publishing), with a change log per version.

## 18. Open decisions (business, legal, architecture)

These must be resolved before the relevant phase can be called complete; do
not invent defaults silently.

1. **Commission:** 10% or 12% (and whether founding partners can have a custom
   rate); rounding rule for minor units; treatment of gateway fees on
   operator-cancellation refunds.
2. **Cancellation policy:** resolve the 14/15-day boundary and inclusive
   wording, processing fee (3–4%) basis, credit-note validity/redemption,
   refundable basis (paid vs total), and force-majeure discretion.
3. **Fees:** who owns and updates the ZimParks/third-party fee schedule, its
   source/effective dates, and whether any fees are platform-collected
   (`prepaid`) versus paid at the gate; confirm the "statutory difference paid
   directly at the gate" implementation.
4. **Retention:** exact accounting/tax retention years (6 vs 7), sensitive
   post-trip period (30 vs 90 days), inquiry retention start point, operator
   document retention, and legal-hold policy.
5. **Agreement:** acceptable e-signature method/evidence under Zimbabwean law,
   platform countersign authority, auto-renew mechanics, termination notice
   channel handling, payout schedule choice, featured placement window.
6. **SLA:** definition of business hours/public holidays and "under 4 hours"
   vs "4 business hours"; whether breaches have any contractual remedy.
7. **Listing/inventory model:** extend `Tour` vs introduce a generic `Listing`
   wrapper before selling lodges/boutique stays/transfers; multiple owners/
   team members per operator.
8. **DSAR identity verification** for non-account travelers and correction
   request handling; consent wording for sensitive data.
9. **ZTA verification method:** manual registry/portal check evidence, who
   signs off, re-verification cadence, and whether any automated check exists.
10. **Contact/placeholders:** platform legal/trading name, domain, support
    WhatsApp/email, DPO contact, authoritative signatory; whether acceptance
    evidence stores IP/user-agent; whether park fee notice is structured data
    or markdown-only.
11. **Voucher delivery:** attachment vs secure link; whether WhatsApp document
    messaging is required; share-link expiry policy.
12. **Credit model:** reuse `CreditNote` or add a separate travel credit for
    date-change credit notes.
13. **Media licence scope:** exact channels (website, social media, itinerary
    proposals, email/WhatsApp, print, paid ads), territory, term, whether
    service-provider sublicensing/AI training is allowed, attribution rules,
    post-termination wind-down window, and whether stock imagery is permitted
    for listings.
14. **Media evidence policy:** whether per-asset attestation under the signed
    agreement is acceptable or which exceptions need formal photographer
    licences, who verifies releases, and the watermark-review criteria.
15. **Market scope and legal reach:** Zimbabwe-only versus EU/UK/international
    travellers determines GDPR/UK GDPR, EU/UK package-travel, consumer,
    accessibility, tax and marketing obligations (see section 21).

## 19. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Publishing incomplete or legally untested text | Compliance/consumer harm; misleading claims | Counsel review gate; placeholder completeness validation; draft/publish workflow; version history; do not publish until section 18 decisions made. |
| Exposure of evidence/PII (director IDs, bank details, guest notes) | Security/privacy breach, CDPA penalties | Private storage with signed access, field encryption, masking/allow-listed DTOs, access audit, PII-free logs/audit metadata, retention purge, DPAs. |
| Financial errors in commission/refund/payout | Overpayments, reconciliation breaks, traveler harm | Integer math and explicit rounding; immutable snapshots; idempotent ledger entries; extended financial-integrity checks; boundary/edge tests; staged rollout. |
| Existing inventory disappears or old bookings break | Revenue/trust loss | Feature flags, legacy adapters, backfill/claim plan, prospective-only policy/commission changes, staging validation. |
| WhatsApp/provider limits, template review, or failures | Leads/vouchers not delivered | Outbox retries and fallback to backup email/secure link; delivery monitoring; test-lead gate; don't block booking state on message delivery. |
| Expiry job falsely pauses listings | Lost bookings, operator friction | UTC/CAT date-boundary tests, advance reminders, grace override with audit, dry-run/observability before enabling. |
| Inbound webhook spoofing | Fake inquiries/state tampering | Raw-body signature verification, replay/idempotency checks, rate limits, no state mutation from message content, validation tests. |
| Scope creep across legal/finance/product | Delays, partial features | Phase gates with acceptance criteria, open-decisions list, MVP alternatives documented per phase. |
| PDF/rendering dependency or injection | Availability/security issue | Allow-listed snapshot rendering, escaping, programmatic renderer (no browser/network fetch), dependency review, renderer failure isolated from payment state. |
| Data residency/processor compliance | Cross-border transfer non-compliance | Processor register/DPAs, data minimisation and scrubbing, selected-Region storage, disclosed transfers, counsel review. |
| Unlicensed or unreleased media published; takedown ineffective | Copyright/privacy infringement, legal claims, reputational harm | MediaLicence records with grantor/scope/term/releases; attestation + spot checks and formal licences for third parties; publish gate; reference-based takedown with CDN/derivative purge; wind-down SOP; counsel-reviewed licence/indemnity terms. |

## 20. Recommended delivery order and definition of done

1. **Phase 0** — legal registry, platform settings, acceptance.
2. **Phase 1** — operator onboarding, private evidence, verification, badge,
   listing gate, expiry.
3. **Phase 1B** — listing media, logistics, media licensing, takedown.
4. **Phase 2** — partner agreement, OTP-backed acceptance/countersign,
   commission source of truth, go-live gate.
5. **Phase 3** — rate plans, mandatory fees, deposit and cancellation policies.
6. **Phase 4** — guest/reference/voucher snapshots, PDF, share links, delivery.
7. **Phase 5** — tiered refunds/credits, commission ledger, payout holds.
8. **Phase 6** — inquiries, inbound WhatsApp, retention, guest DSAR/correction,
   breach runbook.
9. **Phase 7** — operator lead alerts, SLA tracking, test-lead gate.

Phases 0–2 can be worked in parallel after 0's registry lands; 1B depends on 1
and feeds the media readiness gate in 1/2 and the voucher in 4; 4 depends on 1,
1B, and 3; 5 depends on 3 and the commission design in 2; 6 can start alongside
1 for inquiry capture but retention/DSAR tests depend on new models; 7 depends
on 1 and 2.

A phase is done when: models/services/routes/validation are implemented with
permissions and audit actions; migration/backfill scripts are idempotent and
documented; unit/integration/security/financial tests pass; OpenAPI/SDK/API.md
and operational/config/privacy docs are updated; feature flags/rollout notes
exist; staging validation passes for the checklist scenario; and any required
counsel/DPO/business sign-off (sections 18 and 21) is recorded. Do not mark a
phase done while its dependent open decisions are unresolved.

## 21. Legal and compliance concerns register

This register is engineering/operator guidance, not legal advice. Confirm each
item with qualified Zimbabwean counsel, and obtain local advice if the platform
markets to or serves travellers or operators in the EU, UK, US, or other
jurisdictions. Most items require a human/counsel gate even where the API
provides controls; the phase notes show where the engineering hook belongs.

### 21.1 Platform licensing, structure, and insurance

- **Platform's own tourism registration/licence.** The Terms say designated
  tourist facilities and booking platforms must ensure listed hosts hold valid
  registration. Confirm whether the platform itself must register or be
  licensed with the Zimbabwe Tourism Authority as a booking platform, travel
  agent, or tour operator (especially if it packages tours, accommodation, or
  transfers), and whether use of "ZTA-Verified" branding/name needs permission.
  A platform-created "verification" must be described as the platform's check
  of ZTA registration, not as an official ZTA scheme. Counsel/operator gate
  before launch; badge and copy in Phases 0/1.
- **Corporate and business registrations.** Company registration, registered
  address, local-authority business licence, tax clearance, employer/NSSA
  registration if staff are employed, consumer complaint channels, and a
  registered data controller/DPO where required (see 21.6). Company
  secretary/accountant checklist before launch.
- **Platform insurance.** Public/products liability, professional indemnity,
  cyber, and (if packages are sold) insolvency protection/bonding. Operator
  insurance verification does not insure the platform's own liability.
  Broker/counsel review before launch.

### 21.2 Consumer protection, terms, and advertising

- **Intermediary vs principal.** The Terms characterise the platform as
  strictly an intermediary, yet it collects payments, sets/administers refunds,
  and earns commission. Confirm agency/merchant-of-record status, who the
  traveller's contracting party is, and how Zimbabwean consumer law remedies
  apply. This affects terms, VAT/tax, chargebacks, and who is liable for
  operator failure. Counsel opinion before publishing terms and finalising the
  payment/ledger design (Phases 2/5).
- **Unfair terms and exclusions.** Blanket liability exclusions may not be
  enforceable, particularly for the platform's own negligence. Review
  disclaimers, force-majeure clauses, limitation of liability, governing
  law/forum and arbitration clauses for fairness and conspicuous acceptance.
  Keep acceptance evidence (Phase 0) and counsel review of the Terms.
- **Pre-contract disclosures.** Total price including mandatory fees, VAT and
  statutory levies; the USD/ZiG exchange-rate basis for local-payment
  equivalents; deposit and balance dates; cancellation tiers; platform
  identity/address/contact; and complaint process must be clear before
  payment. If targeting EU/UK consumers, distance-selling rules (clear "pay"
  button, order confirmation, pre-contract information, withdrawal rights and
  exemptions) may apply. Align API/listing/voucher content with the published
  terms and have counsel review.
- **Verification and advertising claims.** "ZTA-Verified" and similar badges
  must be substantiated by active, unexpired verification and accurately
  describe what was checked; avoid implying government endorsement or a
  quality/safety guarantee. Misleading urgency/price claims and fake reviews
  are regulated in several markets (EU Omnibus, UK DMCCA) and by general
  consumer law. Badge logic Phase 1; copy counsel-reviewed.
- **Cooling-off/withdrawal rights.** Distance-selling cancellation rights may
  apply to some bookings (accommodation/leisure for specific dates may be
  exempt in some regimes). Ensure the published refund tiers do not undercut
  statutory rights for the relevant travellers. Counsel review.
- **Complaints, ADR, and disputes.** Publish how to complain, expected response
  times, escalation, and the availability of consumer courts/alternative
  dispute resolution. Link support tickets/refund requests and keep evidence
  (Phases 5/6).
- **Accessibility.** If in scope (for example the EU Accessibility Act for
  relevant services), ensure accessible content, forms, and legal/voucher
  documents; otherwise treat accessibility as best practice (alt text is
  already required in Phase 1B). Counsel/frontend review.

### 21.3 Package travel, customer prepayments, and insolvency

- **Package-travel rules.** If the platform combines accommodation, tours, or
  transfers into a package for EU/UK consumers (or other protected markets),
  package-travel legislation may require pre-contract information, transfer/
  cancellation rights, insolvency protection, and liability regardless of
  local law. Assess whether listings/itineraries create packages or linked
  travel arrangements, and whether Zimbabwean travel-package rules apply.
  Counsel market-scope opinion; affects terms, payout holds, and insurance.
- **Customer-money safeguarding.** Deposits collected before service can create
  trust/client-money or payment-service obligations. Determine whether funds
  must be held in a designated/trust account, who owns prepayments before
  service, and whether RBZ/payment-system licensing applies to holding or
  releasing funds. Reflect the outcome in ledger accounts and payout holds
  (Phase 5); consider bonding/insolvency protection.
- **Chargebacks and operator failure.** Define who bears card-network
  chargeback liability and refunds when an operator cancels or fails; hold
  sufficient operator payable/reserve so the platform can fund refunds (Phase
  5). Payment-provider terms may dictate liability.

### 21.4 Payments, tax, and anti-money-laundering

- **Payment regulation and provider terms.** Stripe/Paynow/EcoCash merchant
  terms, permitted-business restrictions, 3DS/SCA for EEA cards, PCI-DSS scope
  (ensure no PAN/CVV/PIN enters logs, traces, or error reporting; keep hosted
  payment fields), mobile-money merchant KYC, settlement currency and FX
  constraints. Merchant-of-record/tax analysis above determines invoicing.
- **Foreign exchange.** Confirm RBZ exchange-control rules for USD Nostro, ZiG,
  and EcoCash settlements; mandatory use of an official exchange rate and
  disclosure; ZiG legal-tender/pricing requirements; and cross-border payout
  mechanics. Bank/FX counsel review before enabling each settlement method.
- **Tax.** Confirm ZIMRA VAT registration and output VAT treatment (on the full
  booking or commission depends on the intermediary/principal analysis),
  tourism levy collection and remittance, withholding tax on payouts or
  contractors, e-invoicing/fiscalisation requirements, tax invoices/credit
  notes, VAT treatment of cancellation fees and refunds, place-of-supply/
  digital-services VAT for non-resident customers, transfer pricing if an
  offshore entity is used, and tax record-retention periods. Accountant/tax
  counsel review; apply to invoices, ledger, voucher, and retention (Phases
  3/5/6).
- **AML/CFT and sanctions.** Assess whether the platform or operators are
  "accountable institutions" under Zimbabwe's anti-money-laundering law;
  apply customer/operator due diligence, beneficial-ownership checks,
  PEP/sanctions screening (including USD-clearing exposure), transaction
  monitoring, suspicious-transaction reporting, and AML record retention
  (often longer than privacy retention). Include anti-bribery rules
  (Prevention of Corruption Act and applicable foreign laws, gifts/hospitality
  to officials). Operator onboarding Phase 1; payouts Phase 5; legal/compliance
  owner needed before payouts go live.
- **Fraud and refund abuse.** Document fraud controls, velocity checks, and
  evidence retention; supports compliance and chargeback disputes.

### 21.5 Contracts, electronic signatures, competition, and vendors

- **Authority and electronic signatures.** Verify the signer is an authorised
  director/representative; confirm electronic-signature and electronic-record
  admissibility under Zimbabwe's electronic transactions law and any consumer
  consent to electronic documents. Retain signed PDFs, hashes, OTP/verification
  evidence, and countersign records (Phase 2). Confirm whether any document
  category needs a wet signature.
- **B2B fairness, renewals, and termination.** Make auto-renewal, notice, and
  termination mechanics clear and evidenced; honour bookings confirmed before
  termination; treat the operator as an independent contractor and respect
  Labour Act obligations for any directly employed staff. Counsel review of
  the founding partner agreement.
- **Competition-law risk.** Rate-parity/MFN clauses, "no side-stepping"/
  non-circumvention covenants, exclusivity, and resale-price maintenance can
  raise competition-law concerns. Have counsel review scope, duration,
  enforcement, and platform ranking/neutrality under Zimbabwe's competition
  law. Do not assume the clauses in the template are automatically
  enforceable.
- **Data-processing terms with operators.** Operators receive guest personal
  data (names, contact details, dietary/health/accessibility notes). Agree
  controller/processor (or joint-controller) roles under CDPA/GDPR, purpose
  limitation, security, breach notification, retention/deletion, sub-processor
  restrictions, and a ban on using guest data for the operator's own marketing
  outside the booking. Add an operator DPA/acceptance at onboarding
  (Phases 1/2); the privacy notice must describe the sharing.
- **Vendor contracts.** Put DPAs/contracts in place with AWS/hosting,
  Cloudinary, Stripe, Paynow/EcoCash, Meta/WhatsApp, Mailtrap/SMTP,
  Sentry/observability backends, and any e-signature provider. Review data
  residency, sub-processors, breach/liability, termination/data return, and
  cross-border safeguards. Keep a processor register.

### 21.6 Privacy and international data compliance

- **CDPA operational obligations.** The repository's [PRIVACY.md](./PRIVACY.md)
  already flags controller registration/licensing, DPO appointment, and
  processor agreements as outstanding operator/counsel actions. Add records of
  processing, DPIAs for high-risk processing (health/dietary data, passport/
  ID, children, images of people, profiling/tracking if introduced), privacy
  by design, and breach-notification procedures. Verify the policy's stated
  POTRAZ 24-hour and individual 72-hour timelines against the law/regulations
  with counsel (GDPR's 72-hour regulator deadline is different). Phase 6 plus
  operational sign-off.
- **Lawful basis and special-category data.** Health/dietary/accessibility
  notes, passport/ID copies, and children's data require a clear lawful basis,
  heightened security, minimisation, and retention. Record explicit consent/
  guardian attestation where required (Phases 1B/4/6); restrict access and
  sharing to need-to-know.
- **International reach (GDPR/UK GDPR and others).** If the platform offers
  services to or monitors EU/UK travellers, GDPR/UK GDPR may apply: lawful
  basis, transparency, DPO/representative assessment, DPIA, international
  transfer mechanisms (SCCs/IDTA), special-category consent, children's data,
  cookie/ePrivacy rules, subject rights, and breach reporting. Marketing by
  WhatsApp/SMS/email must satisfy ePrivacy/PECR and local anti-spam rules
  (plus CAN-SPAM for US recipients). Decide market scope with counsel
  (section 18 item 15); engineering must support consent/withdrawal and
  export/erase.
- **Analytics and cookies.** The current backend assumes no tracking cookies;
  if the frontend adds analytics/ads/tags, implement consent and notice and
  update the privacy notice. Coordinate with frontend before launch.
- **Retention vs erasure.** Financial, tax, and AML retention obligations
  override data-subject erasure in part. Document the exception basis, apply
  legal holds, and communicate partial outcomes (Phase 6 tests).
- **Messaging-channel terms.** Meta/WhatsApp Business Terms and Business
  Messaging Policy (opt-in, template approval, 24-hour customer-service
  window, business verification, data processing terms), Twilio/SMTP
  acceptable-use rules, sender authentication (SPF/DKIM/DMARC), and anti-spam
  compliance. Keep alert text data-minimal (Phase 7).

### 21.7 Operator obligations, safety, and incidents

- **Sector licensing and insurance verification.** Verify ZTA registration,
  Pro/Learner Guide licences, Passenger Liability Insurance and operator
  permits, Public Liability Insurance, and vehicle roadworthiness with the
  issuer/registry where possible, not just uploaded scans; track expiry
  (Phase 1). Confirm the platform's liability if verification is incorrect or
  a licence lapses after listing.
- **Duty of care and incident handling.** The platform's own duty to travellers
  may not be fully excludable by contract. Cover health/safety information,
  emergency contacts and procedures, park/weather closure alerts, incident
  reporting and evidence, child safeguarding and guide vetting,
  anti-trafficking, animal welfare, and park/EMA filming or drone permits.
  Terms + ops runbook + insurance; counsel review.
- **Travel documents and advisories.** Passport/visa/KAZA/health requirements
  are the traveller's responsibility per the Terms, but the platform still
  needs accurate information, timely advisories, and no misleading safety
  claims; travel-insurance requirement wording should be counsel-reviewed.
- **Bribery, sanctions, and human rights.** Anti-bribery controls for
  interactions with officials/operators; sanctions screening where applicable;
  responsible sourcing/community and conservation obligations may be
  contractual or reputational risks.

### 21.8 Records, evidence, and enforcement

- **Legal holds and retention.** Preserve contracts, acceptances, signed
  agreements, vouchers, invoices, ledger entries, audit logs, operator
  verification evidence, incident records, and complaints for the applicable
  tax/AML/contract limitation periods. Retention/erasure jobs must check legal
  holds first (Phase 6).
- **Evidence quality.** Hashes/versions for agreements and legal documents,
  acceptance timestamps, operator verification decisions, cancellation/refund
  timestamps, payout records, and incident logs should be retrievable for
  disputes and regulators. Audit records stay append-only and PII-minimal.
- **Governance.** Record decisions on policy versions, operator agreements,
  market expansion, processor selection, DPIAs, and counsel sign-offs so
  compliance evidence exists beyond code.
